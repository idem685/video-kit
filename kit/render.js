#!/usr/bin/env node
/**
 * Render de frames por rango, con caché y workers.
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
  arg, flag, loadProject, hashScene, browserPath
} = require('./project');

const project = loadProject();
const from = Math.max(0, parseInt(arg('from', '0'), 10));
const to = Math.min(project.frames, parseInt(arg('to', String(project.frames)), 10));
const format = arg('format', 'png');
const quality = parseInt(arg('quality', '95'), 10);
const workers = Math.max(1, parseInt(arg('workers', '2'), 10));
const useCache = flag('cache', true);
const draft = flag('draft', false);
const rawScale = parseFloat(arg('scale', draft ? '0.5' : '1'));
const scale = Number.isFinite(rawScale) ? Math.max(0.1, Math.min(1, rawScale)) : 1;
const outputWidth = Math.round(project.width * scale);
const outputHeight = Math.round(project.height * scale);
const defaultOut = scale === 1
  ? project.outDir
  : path.join(project.outDir, `draft_${outputWidth}x${outputHeight}`);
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
  fs.mkdirSync(outDir, { recursive: true });

  const hash = require('crypto').createHash('sha1').update([
    hashScene(project.sceneDir),
    JSON.stringify(project.config),
    JSON.stringify(project.timeline || null),
    project.width, project.height, project.fps, format, quality,
    'scale', scale, outputWidth, outputHeight
  ].join('|')).digest('hex');

  let manifest = { hash: null, frames: [] };
  if (useCache && fs.existsSync(manifestPath)) {
    try { manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')); } catch {}
  }

  const existing = new Set(manifest.hash === hash ? manifest.frames : []);
  const frames = [];
  for (let f = from; f < to; f++) {
    const file = frameName(f);
    if (!existing.has(file) || !fs.existsSync(path.join(outDir, file))) frames.push(f);
  }

  if (!frames.length) {
    console.log(`Cache OK: ${from}-${to - 1} ya están renderizados (${hash.slice(0, 8)}).`);
    return;
  }

  console.log(`Render ${frames.length} frames (${from}-${to - 1}) · ${workers} worker(s) · ${format}${format === 'jpeg' ? ` q${quality}` : ''} · layout ${project.width}x${project.height}@${project.fps} · salida ${outputWidth}x${outputHeight} (scale ${scale})`);
  const browser = await puppeteer.launch({
    executablePath: browserPath(project),
    headless: 'new',
    args: ['--hide-scrollbars', '--disable-gpu', '--force-color-profile=srgb', '--font-render-hinting=none']
  });

  const chunks = Array.from({ length: workers }, () => []);
  frames.forEach((f, i) => chunks[i % workers].push(f));

  async function runChunk(chunk, workerId) {
    if (!chunk.length) return;
    const page = await browser.newPage();
    await page.setViewport({ width: project.width, height: project.height, deviceScaleFactor: scale });
    await page.evaluateOnNewDocument((config, timeline) => {
      window.__PROJECT__ = config;
      window.__TIMELINE__ = timeline;
    }, project.config, project.timeline);
    await page.goto(pathToFileURL(project.scenePath).href, { waitUntil: 'networkidle0' });
    await page.waitForFunction('window.__ready === true', { timeout: 30000 });
    await page.evaluate(() => document.fonts.ready);
    for (const f of chunk) {
      await page.evaluate(n => window.renderFrame(n), f);
      await page.evaluate(() => new Promise(r => requestAnimationFrame(r)));
      const file = path.join(outDir, frameName(f));
      if (format === 'jpeg') {
        await page.screenshot({ path: file, type: 'jpeg', quality });
      } else {
        await page.screenshot({ path: file, type: 'png' });
      }
      if (workerId === 0 && chunk.indexOf(f) % 100 === 0) console.log(`w${workerId} frame ${f}`);
    }
    await page.close();
  }

  await Promise.all(chunks.map((c, i) => runChunk(c, i)));
  await browser.close();

  const all = Array.from(new Set([
    ...(manifest.hash === hash ? manifest.frames : []),
    ...frames.map(frameName)
  ]));
  fs.writeFileSync(manifestPath, JSON.stringify({
    hash,
    format,
    quality: format === 'jpeg' ? quality : null,
    width: project.width,
    height: project.height,
    output_width: outputWidth,
    output_height: outputHeight,
    scale,
    fps: project.fps,
    frames: all
  }, null, 2));
  console.log(`OK ${frames.length} frames ${outputWidth}x${outputHeight} en ${path.relative(process.cwd(), outDir) || outDir}`);
}

main().catch(err => { console.error(err.message || err); process.exit(1); });
