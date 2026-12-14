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
const { arg, loadProject, browserPath, findFfmpeg } = require('./project');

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
  console.log(`Planos: ${frames.length} · layout ${project.width}x${project.height} · captura ${outputWidth}x${outputHeight} (scale ${scale})`);

  const browser = await puppeteer.launch({
    executablePath: browserPath(project),
    headless: 'new',
    args: ['--hide-scrollbars', '--disable-gpu', '--force-color-profile=srgb', '--font-render-hinting=none']
  });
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
  await page.goto(pathToFileURL(project.scenePath).href, { waitUntil: 'networkidle0' });
  await page.waitForFunction('window.__ready === true', { timeout: 30000 });
  await page.evaluate(() => document.fonts.ready);

  const files = [];
  for (let i = 0; i < frames.length; i++) {
    const item = frames[i];
    const index = String(i + 1).padStart(2, '0');
    const safeName = String(item.name).replace(/[^\w-]+/g, '_');
    const target = path.join(previewRoot, `plan_${index}_${safeName}.png`);
    const tmp = path.join(previewRoot, `_tmp_${index}.png`);
    await page.evaluate(n => window.renderFrame(n), item.frame);
    await page.evaluate(() => new Promise(r => requestAnimationFrame(r)));
    await page.screenshot({ path: target, type: 'png' });
    fs.copyFileSync(target, tmp);
    files.push(target);
    console.log(`${String(item.frame).padStart(5, '0')}  ${safeName}  -> ${path.basename(target)}`);
  }
  await page.close();
  await browser.close();

  try {
    const sheet = ffmpegSheet(files);
    console.log(`\nContact sheet: ${path.relative(process.cwd(), sheet)}`);
  } catch (error) {
    console.warn(`\nNo pude armar la hoja con ffmpeg (${error.message}). Los planos individuales quedaron en ${previewRoot}.`);
  } finally {
    for (const name of fs.readdirSync(previewRoot)) {
      if (name.startsWith('_tmp_')) fs.unlinkSync(path.join(previewRoot, name));
    }
  }
}

main().catch(err => { console.error(err.message || err); process.exit(1); });
