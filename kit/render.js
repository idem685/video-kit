#!/usr/bin/env node
/**
 * Render de frames por rango, con caché incremental y workers.
 *
 * Uso:
 *   node kit/render.js --project projects/mi-video --from 0 --to 240
 *   node kit/render.js --project projects/mi-video --draft --format jpeg
 *   node kit/render.js --project projects/mi-video --scale 0.5 --format jpeg
 *   node kit/render.js --project projects/mi-video --cache false
 *
 * Modo draft:
 *   --draft equivale a --scale 0.5 (540x960 en un proyecto 1080x1920).
 *   El viewport sigue siendo 1080x1920 y deviceScaleFactor=0.5: el layout,
 *   los saltos de línea y las zonas seguras son idénticos al render final.
 *   La salida va a renders/frames/draft_<ancho>x<alto> si no se pasa --out.
 *
 * Perfiles y gates:
 *   --profile draft    resolución de revisión (scale < 1). Requiere aprobación
 *                      vigente de la etapa contact.
 *   --profile master   resolución nativa (scale 1, png, dir final). Requiere
 *                      aprobación vigente del draft.
 *   --profile explore  frames sueltos a escala reducida, sin gate y nunca
 *                      encodeables como draft/master.
 *   Sin --profile se infiere de scale/formato/salida; si hay ambigüedad se
 *   aborta. No hay --force: no se puede saltear una aprobación.
 *
 * Caché (O2/O3):
 *   - La identidad de los frames es el render_key (visual_hash + parámetros
 *     de captura). Un frame solo se reutiliza si está en el manifiesto, el
 *     archivo existe con tamaño > 0 y el manifiesto corresponde al
 *     render_key actual. Existir en disco no alcanza.
 *   - Cada frame se captura a un temporal, se renombra al destino y se
 *     persiste el manifiesto (escritura atómica) en cada frame. Una
 *     interrupción (SIGINT/SIGTERM o corte forzado) conserva el progreso
 *     confirmado; la corrida siguiente re-renderiza solo lo que falta.
 *   - Manifiestos de versiones anteriores (sin render_key) se consideran
 *     incompatibles: no se reutiliza ningún frame de procedencia no
 *     validable y se reconstruye la caché en la primera corrida.
 *
 * Telemetría (O1): una línea por corrida en renders/runs.jsonl con
 *   browser_launch_ms, page_ready_ms, eval_ms_median y
 *   screenshot_ms_median medidos por separado.
 *
 * La escena debe exponer:
 *   window.__ready === true
 *   window.renderFrame(n)  // dibuja el frame n (0-based)
 *
 * El motor inyecta window.__PROJECT__ y window.__TIMELINE__ antes de cargar la página.
 */
const puppeteer = require('puppeteer-core');
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');
const {
  arg, flag, loadProject, computeHashes, rendererId, browserPath, startRun, median, BROWSER_ARGS
} = require('./project');
const approval = require('./approval');
const elements = require('./elements');

const project = loadProject();
const explicitProfile = arg('profile', null);
const from = Math.max(0, parseInt(arg('from', '0'), 10));
const to = Math.min(project.frames, parseInt(arg('to', String(project.frames)), 10));
const format = arg('format', 'png') === 'jpg' ? 'jpeg' : arg('format', 'png');
const quality = parseInt(arg('quality', '95'), 10);
// Default 1: en el hardware de referencia (Ryzen 7 3700U, 7,4 GB RAM) las
// páginas paralelas no aceleraron el render de la escena starter. Se puede
// subir con --workers según la escena; los píxeles resultantes no cambian.
const workers = Math.max(1, parseInt(arg('workers', '1'), 10));
const useCache = flag('cache', true);
const draft = flag('draft', false);
const defaultScale = draft || explicitProfile === 'draft' || explicitProfile === 'explore' ? '0.5' : '1';
const rawScale = parseFloat(arg('scale', defaultScale));
const scale = Number.isFinite(rawScale) ? Math.max(0.1, Math.min(1, rawScale)) : 1;
const outputWidth = Math.round(project.width * scale);
const outputHeight = Math.round(project.height * scale);
const defaultOut = scale === 1
  ? project.outDir
  : path.join(project.outDir, `${explicitProfile === 'explore' ? 'explore' : 'draft'}_${outputWidth}x${outputHeight}`);
const explicitOut = arg('out', null);
const outDir = path.resolve(project.dir, arg('out', defaultOut));
if (scale < 1 && explicitOut && outDir === path.resolve(project.outDir)) {
  throw new Error('En modo draft no escribas en el directorio de frames final. Usá el default o --out distinto.');
}
const ext = format === 'jpeg' ? 'jpg' : 'png';
const manifestPath = path.join(outDir, '.render_manifest.json');

function frameName(n) {
  return `f_${String(n).padStart(5, '0')}.${ext}`;
}

async function main() {
  if (from >= to) throw new Error('Rango inválido: --from debe ser menor que --to.');
  if (!fs.existsSync(project.scenePath)) throw new Error(`No existe la escena: ${project.scenePath}`);

  const profile = approval.resolveRenderProfile(project, {
    explicit: explicitProfile,
    scale,
    format,
    outDir
  });
  const hashes = computeHashes(project, { scale, format, quality });
  const run = startRun(project, 'render', {
    frames_total: project.frames,
    workers,
    scale,
    format
  });
  run.set({
    visual_hash: hashes.visual_hash,
    config_hash: hashes.config_hash,
    render_key: hashes.render_key
  });

  // Gate de aprobación humana: se evalúa antes de crear directorios o lanzar
  // el navegador. Si falta o caducó, no se genera ni un frame.
  const gate = approval.checkRenderGate(project, profile);
  if (!gate.ok) {
    run.finish('blocked', { exit_code: 1, error: gate.message });
    console.error(`\nGATE ${String(gate.blockedBy || gate.stage || profile).toUpperCase()} — render bloqueado`);
    console.error(gate.message);
    process.exit(1);
  }
  console.log(`Perfil: ${profile}${profile === 'master' ? ' (resolución nativa)' : profile === 'draft' ? ' (resolución de revisión)' : ''}`);

  // Valida elements/rutas de imagen/subtítulos antes de crear directorios o lanzar el navegador.
  const sceneData = elements.browserPayload(project);

  fs.mkdirSync(outDir, { recursive: true });

  // Limpieza de temporales de frames de corridas anteriores cortadas.
  for (const name of fs.readdirSync(outDir)) {
    if (name.startsWith('.tmp_f_')) { try { fs.unlinkSync(path.join(outDir, name)); } catch {} }
  }

  // --- Reconstrucción de la caché desde el manifiesto ---------------------
  let manifest = null;
  if (useCache && fs.existsSync(manifestPath)) {
    try { manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')); } catch {}
  }
  const manifestValid = !!manifest
    && manifest.render_key === hashes.render_key
    && manifest.visual_hash === hashes.visual_hash;
  if (useCache && manifest && !manifestValid) {
    console.log('Manifiesto anterior incompatible (sin render_key actual): se reconstruye la caché.');
  }
  const done = new Set(manifestValid && Array.isArray(manifest.frames) ? manifest.frames : []);

  const persistManifest = () => {
    const data = {
      visual_hash: hashes.visual_hash,
      config_hash: hashes.config_hash,
      render_key: hashes.render_key,
      profile,
      renderer_id: rendererId(project),
      format,
      quality: format === 'jpeg' ? quality : null,
      width: project.width,
      height: project.height,
      output_width: outputWidth,
      output_height: outputHeight,
      scale,
      fps: project.fps,
      frames: [...done].sort()
    };
    const tmp = `${manifestPath}.tmp.${process.pid}`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
    // En Windows, rename sobre un destino abierto por otro lector puede dar
    // EPERM transitorio: reintentar unas veces antes de declarar el error.
    let lastErr = null;
    for (let attempt = 0; attempt < 12; attempt++) {
      try { fs.renameSync(tmp, manifestPath); return; } catch (err) {
        lastErr = err;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
      }
    }
    throw lastErr;
  };

  const missing = [];
  let cachedCount = 0;
  for (let f = from; f < to; f++) {
    const file = frameName(f);
    const full = path.join(outDir, file);
    let valid = false;
    if (done.has(file) && fs.existsSync(full)) {
      try { valid = fs.statSync(full).size > 0; } catch {}
    }
    if (valid) cachedCount++;
    else missing.push(f);
  }
  run.set({ frames_cached: cachedCount, frames_rendered: 0 });

  let browser = null;
  let signal = null;
  let outcomeError = null;
  const evalMs = [];
  const shotMs = [];
  let renderedThisRun = 0;

  const onSignal = sig => {
    if (signal) process.exit(sig === 'SIGINT' ? 130 : 143);
    signal = sig;
  };
  process.on('SIGINT', onSignal);
  process.on('SIGTERM', onSignal);

  try {
    if (!missing.length) {
      console.log(`Cache OK: ${from}-${to - 1} ya están renderizados (${hashes.render_key.slice(0, 8)}).`);
    } else {
      console.log(`Render ${missing.length} frames (${from}-${to - 1}) · ${workers} worker(s) · ${format}${format === 'jpeg' ? ` q${quality}` : ''} · layout ${project.width}x${project.height}@${project.fps} · salida ${outputWidth}x${outputHeight} (scale ${scale})`);
      const tLaunch = performance.now();
      browser = await puppeteer.launch({
        executablePath: browserPath(project),
        headless: 'new',
        args: BROWSER_ARGS
      });
      run.set({ browser_launch_ms: Math.round(performance.now() - tLaunch) });

      const chunks = Array.from({ length: workers }, () => []);
      missing.forEach((f, i) => chunks[i % workers].push(f));

      const runChunk = async (chunk, workerId) => {
        if (!chunk.length) return;
        const page = await browser.newPage();
        await page.setViewport({ width: project.width, height: project.height, deviceScaleFactor: scale });
        await elements.attachSceneData(page, project, sceneData);
        const tReady = performance.now();
        await page.goto(pathToFileURL(project.scenePath).href, { waitUntil: 'networkidle0' });
        await elements.waitSceneElements(page);
        await page.waitForFunction('window.__ready === true', { timeout: 30000 });
        await page.evaluate(() => document.fonts.ready);
        const readyMs = Math.round(performance.now() - tReady);
        run.set({ page_ready_ms: Math.max(run.page_ready_ms || 0, readyMs) });

        for (const f of chunk) {
          if (signal) break;
          const tEval = performance.now();
          await page.evaluate(n => window.renderFrame(n), f);
          await page.evaluate(() => new Promise(r => requestAnimationFrame(r)));
          evalMs.push(performance.now() - tEval);

          const tShot = performance.now();
          const tmpFile = path.join(outDir, `.tmp_f_${String(f).padStart(5, '0')}.${ext}.${process.pid}.tmp`);
          if (format === 'jpeg') {
            await page.screenshot({ path: tmpFile, type: 'jpeg', quality });
          } else {
            await page.screenshot({ path: tmpFile, type: 'png' });
          }
          shotMs.push(performance.now() - tShot);

          fs.renameSync(tmpFile, path.join(outDir, frameName(f)));
          done.add(frameName(f));
          renderedThisRun++;
          run.set({ frames_rendered: renderedThisRun });
          persistManifest();
          if (workerId === 0 && renderedThisRun % 100 === 0) console.log(`w${workerId} frame ${f}`);
        }
        await page.close();
      };

      await Promise.all(chunks.map((c, i) => runChunk(c, i)));
    }
  } catch (err) {
    outcomeError = err;
  } finally {
    process.removeListener('SIGINT', onSignal);
    process.removeListener('SIGTERM', onSignal);
    if (browser) { try { await browser.close(); } catch {} }
  }

  const medians = { eval_ms_median: median(evalMs), screenshot_ms_median: median(shotMs) };
  if (signal) {
    run.finish('interrupted', {
      ...medians,
      exit_code: signal === 'SIGINT' ? 130 : 143,
      error: `Interrumpido por ${signal}; ${done.size} frame(s) confirmados en manifiesto.`
    });
    console.log(`Render interrumpido (${signal}): progreso confirmado en ${path.relative(process.cwd(), manifestPath)}.`);
    process.exit(signal === 'SIGINT' ? 130 : 143);
  }
  if (outcomeError) {
    run.finish('error', { ...medians, exit_code: 1, error: outcomeError.message || String(outcomeError) });
    throw outcomeError;
  }

  persistManifest();
  run.finish('ok', medians);
  if (missing.length) {
    console.log(`OK ${missing.length} frames ${outputWidth}x${outputHeight} en ${path.relative(process.cwd(), outDir) || outDir}`);
  }
}

main().catch(err => { console.error(err.message || err); process.exit(1); });
