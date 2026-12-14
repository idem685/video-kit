#!/usr/bin/env node
/**
 * contact.js — Contact sheet / styleframes: un frame por plano, a resolución de revisión.
 *
 * Uso:
 *   node kit/contact.js --project projects/mi-video
 *   node kit/contact.js --project projects/mi-video --frames 0,240,600,1260
 *
 * Los planos se capturan a 540x960 (scale 0.5) sobre un viewport 1080x1920:
 * el layout es idéntico al final, solo cambia la resolución de salida.
 * --scale solo puede reducir; nunca supera 0.5.
 * Si project.json define approval_frames, usa esos.
 *
 * Salida: renders/previews/plans/plan_XX_<name>.png + plan_contact_sheet.png
 *         + .contact_manifest.json (identidad de lo revisado; lo lee approve.js)
 *
 * Este script es de la etapa contact: no habilita por sí solo ninguna etapa
 * posterior. La aprobación se registra con kit/approve.js --stage contact
 * después de que el usuario apruebe explícitamente la hoja.
 */
const puppeteer = require('puppeteer-core');
const path = require('path');
const fs = require('fs');
const { execFileSync } = require('child_process');
const { pathToFileURL } = require('url');
const { arg, loadProject, computeHashes, browserPath, findFfmpeg, startRun, median, BROWSER_ARGS } = require('./project');
const approval = require('./approval');
const elements = require('./elements');

const project = loadProject();
const previewRoot = path.resolve(project.dir, arg('out', path.join(project.previewDir, 'plans')));
const requestedScale = parseFloat(arg('scale', '0.5'));
const scale = Math.max(0.1, Math.min(0.5, Number.isFinite(requestedScale) ? requestedScale : 0.5));
const outputWidth = Math.round(project.width * scale);
const outputHeight = Math.round(project.height * scale);

function contactManifestPath() {
  return path.join(previewRoot, '.contact_manifest.json');
}

function clearPreviousArtifacts() {
  if (!fs.existsSync(previewRoot)) return;
  for (const name of fs.readdirSync(previewRoot)) {
    if (/^plan_\d+_.*\.png$/.test(name) || name === 'plan_contact_sheet.png' || name.startsWith('_tmp_')) {
      try { fs.unlinkSync(path.join(previewRoot, name)); } catch {}
    }
  }
  try { fs.unlinkSync(contactManifestPath()); } catch {}
}

function ffmpegSheet(files) {
  const ffmpeg = findFfmpeg(project);
  const cols = 3;
  const rows = Math.ceil(files.length / cols);
  const cellW = 360;
  const cellH = Math.round(cellW * project.height / project.width);
  const pattern = path.join(previewRoot, '_tmp_%02d.png');
  const sheet = path.join(previewRoot, 'plan_contact_sheet.png');
  const vf = [
    `scale=${cellW}:${cellH}:force_original_aspect_ratio=decrease`,
    `pad=${cellW}:${cellH}:(ow-iw)/2:(oh-ih)/2:color=0x111111`,
    `tile=${cols}x${rows}:padding=8:margin=8:color=0x111111`
  ].join(',');
  const args = [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-framerate', '1', '-start_number', '1', '-i', pattern,
    '-vf', vf, '-frames:v', '1', sheet
  ];
  execFileSync(ffmpeg, args, { stdio: 'inherit' });
  return sheet;
}

function writeContactManifest({ frames, files, sheet, hashes, selectionSource, configFramesIdentity }) {
  const plans = frames.map((item, i) => {
    const rel = path.basename(files[i]);
    return { name: String(item.name), frame: Number(item.frame), file: rel, sha1: approval.sha1File(files[i]) };
  });
  const sheetInfo = sheet ? {
    file: path.basename(sheet),
    sha1: approval.sha1File(sheet),
    bytes: fs.statSync(sheet).size
  } : null;
  const manifest = {
    version: 1,
    profile: approval.CONTACT,
    created_at: new Date().toISOString(),
    visual_hash: hashes.visual_hash,
    render_key: hashes.render_key,
    scale,
    layout: `${project.width}x${project.height}`,
    output_width: outputWidth,
    output_height: outputHeight,
    frames_identity: approval.framesIdentityHash(frames),
    selection_source: selectionSource,
    config_frames_identity: configFramesIdentity,
    plans,
    sheet: sheetInfo
  };
  fs.writeFileSync(contactManifestPath(), JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  return manifest;
}

async function main() {
  if (!fs.existsSync(project.scenePath)) throw new Error(`No existe la escena: ${project.scenePath}`);
  fs.mkdirSync(previewRoot, { recursive: true });
  clearPreviousArtifacts();
  const framesArg = arg('frames', null);
  const frames = approval.approvalFrames(project, framesArg);
  if (!frames.length) throw new Error('No hay planos válidos para el contact sheet (revisá approval_frames).');
  // Valida elements/rutas/subtítulos antes de crear archivos o lanzar el navegador.
  const sceneData = elements.browserPayload(project);
  const run = startRun(project, 'contact', {
    frames_total: frames.length,
    workers: 1,
    scale,
    format: 'png'
  });
  const hashes = computeHashes(project, { scale, format: 'png' });
  run.set({
    visual_hash: hashes.visual_hash,
    config_hash: hashes.config_hash,
    render_key: hashes.render_key
  });
  console.log(`Planos: ${frames.length} · layout ${project.width}x${project.height} · captura ${outputWidth}x${outputHeight} (scale ${scale})`);

  const evalMs = [];
  const shotMs = [];
  let browser = null;
  let outcomeError = null;
  let sheet = null;
  try {
    const tLaunch = performance.now();
    browser = await puppeteer.launch({
      executablePath: browserPath(project),
      headless: 'new',
      args: BROWSER_ARGS
    });
    run.set({ browser_launch_ms: Math.round(performance.now() - tLaunch) });
    const page = await browser.newPage();
    await page.setViewport({
      width: project.width,
      height: project.height,
      deviceScaleFactor: scale
    });
    await elements.attachSceneData(page, project, sceneData);
    const tReady = performance.now();
    await page.goto(pathToFileURL(project.scenePath).href, { waitUntil: 'networkidle0' });
    await elements.waitSceneElements(page);
    await page.waitForFunction('window.__ready === true', { timeout: 30000 });
    await page.evaluate(() => document.fonts.ready);
    run.set({ page_ready_ms: Math.round(performance.now() - tReady) });

    const files = [];
    for (let i = 0; i < frames.length; i++) {
      const item = frames[i];
      const index = String(i + 1).padStart(2, '0');
      const safeName = String(item.name).replace(/[^\w-]+/g, '_');
      const target = path.join(previewRoot, `plan_${index}_${safeName}.png`);
      const tmp = path.join(previewRoot, `_tmp_${index}.png`);
      const tEval = performance.now();
      await page.evaluate(n => window.renderFrame(n), item.frame);
      await page.evaluate(() => new Promise(r => requestAnimationFrame(r)));
      evalMs.push(performance.now() - tEval);
      const tShot = performance.now();
      await page.screenshot({ path: target, type: 'png' });
      shotMs.push(performance.now() - tShot);
      fs.copyFileSync(target, tmp);
      files.push(target);
      run.set({ frames_rendered: files.length });
      console.log(`${String(item.frame).padStart(5, '0')}  ${safeName}  -> ${path.basename(target)}`);
    }
    await page.close();

    try {
      sheet = ffmpegSheet(files);
      console.log(`\nContact sheet: ${path.relative(process.cwd(), sheet)}`);
    } catch (error) {
      console.warn(`\nNo pude armar la hoja con ffmpeg (${error.message}). Los planos individuales quedaron en ${previewRoot}.`);
      console.warn('Sin hoja completa no se puede aprobar la etapa contact.');
    }
  } catch (err) {
    outcomeError = err;
  } finally {
    if (browser) { try { await browser.close(); } catch {} }
    if (fs.existsSync(previewRoot)) {
      for (const name of fs.readdirSync(previewRoot)) {
        if (name.startsWith('_tmp_')) { try { fs.unlinkSync(path.join(previewRoot, name)); } catch {} }
      }
    }
  }

  const medians = { eval_ms_median: median(evalMs), screenshot_ms_median: median(shotMs) };
  if (outcomeError) {
    run.finish('error', { ...medians, exit_code: 1, error: outcomeError.message || String(outcomeError) });
    throw outcomeError;
  }
  if (!sheet) {
    run.finish('error', { ...medians, exit_code: 1, error: 'La hoja de contactos no se generó' });
    throw new Error('La hoja de contactos no se generó: sin hoja no se puede aprobar la etapa contact.');
  }
  const files = frames.map((item, i) => {
    const safeName = String(item.name).replace(/[^\w-]+/g, '_');
    return path.join(previewRoot, `plan_${String(i + 1).padStart(2, '0')}_${safeName}.png`);
  });
  writeContactManifest({
    frames,
    files,
    sheet,
    hashes,
    selectionSource: framesArg ? 'cli' : 'config',
    configFramesIdentity: approval.framesIdentityHash(approval.approvalFrames(project, null))
  });
  run.finish('ok', medians);
  console.log(`Registro: ${path.relative(process.cwd(), contactManifestPath())}`);
  console.log('\nMostrá la hoja al usuario y pedile aprobación explícita de la dirección visual.');
  console.log(`Después: node kit/approve.js --project ${approval.cliProjectPath(project)} --stage contact`);
}

main().catch(err => { console.error(err.message || err); process.exit(1); });
