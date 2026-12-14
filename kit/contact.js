#!/usr/bin/env node
/**
 * Contact sheet de aprobación: un frame por plano, a media resolución.
 *
 * Uso:
 *   node kit/contact.js --project projects/mi-video
 *   node kit/contact.js --project projects/mi-video --frames 0,240,600,1260
 *
 * Los planos se capturan a 540x960 (scale 0.5) sobre un viewport 1080x1920:
 * el layout es idéntico al final, solo cambia la resolución de salida.
 * --scale solo puede reducir; nunca supera 0.5.
 * Si project.json define approval_frames, usa esos.
 * Salida: renders/previews/plans/plan_XX_<name>.png + plan_contact_sheet.png
 */
const puppeteer = require('puppeteer-core');
const path = require('path');
const fs = require('fs');
const { execFileSync } = require('child_process');
const { pathToFileURL } = require('url');
const { arg, loadProject, computeHashes, browserPath, findFfmpeg, startRun, median, BROWSER_ARGS } = require('./project');

const project = loadProject();
const previewRoot = path.resolve(project.dir, arg('out', path.join(project.previewDir, 'plans')));
const requestedScale = parseFloat(arg('scale', '0.5'));
const scale = Math.max(0.1, Math.min(0.5, Number.isFinite(requestedScale) ? requestedScale : 0.5));
const outputWidth = Math.round(project.width * scale);
const outputHeight = Math.round(project.height * scale);

function approvalFrames() {
  const raw = arg('frames', null);
  if (raw) {
    return raw.split(',').map((n, i) => ({ name: String(i + 1).padStart(2, '0'), frame: parseInt(n, 10) }));
  }
  const configured = project.config.approval_frames;
  if (Array.isArray(configured) && configured.length) {
    return configured.map((item, i) => ({
      name: typeof item === 'number' ? String(i + 1).padStart(2, '0') : (item.name || String(i + 1).padStart(2, '0')),
      frame: typeof item === 'number' ? item : item.frame
    }));
  }
  return [
    { name: 'inicio', frame: 0 },
    { name: 'medio', frame: Math.floor(project.frames / 2) },
    { name: 'cierre', frame: project.frames - 1 }
  ];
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

async function main() {
  if (!fs.existsSync(project.scenePath)) throw new Error(`No existe la escena: ${project.scenePath}`);
  fs.mkdirSync(previewRoot, { recursive: true });
  const frames = approvalFrames().filter(item => item.frame >= 0 && item.frame < project.frames);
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
    await page.evaluateOnNewDocument((config, timeline) => {
      window.__PROJECT__ = config;
      window.__TIMELINE__ = timeline;
    }, project.config, project.timeline);
    const tReady = performance.now();
    await page.goto(pathToFileURL(project.scenePath).href, { waitUntil: 'networkidle0' });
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
      const sheet = ffmpegSheet(files);
      console.log(`\nContact sheet: ${path.relative(process.cwd(), sheet)}`);
    } catch (error) {
      console.warn(`\nNo pude armar la hoja con ffmpeg (${error.message}). Los planos individuales quedaron en ${previewRoot}.`);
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
  run.finish('ok', medians);
}

main().catch(err => { console.error(err.message || err); process.exit(1); });
