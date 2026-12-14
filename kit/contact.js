#!/usr/bin/env node
/**
 * contact.js — Contact sheet / styleframes: planos de revisión y hoja etiquetada.
 *
 * Uso:
 *   node kit/contact.js --project projects/mi-video
 *   node kit/contact.js --project projects/mi-video --frames 0,240,600,1260
 *   node kit/contact.js --project projects/mi-video --max-plans 12
 *
 * Precedencia de selección (kit/contact-plans.js):
 *   --frames > approval_frames array > auto (si timeline aporta estructura)
 *   > fallback legacy de 3 planos.
 * La selección automática propone puntos técnicos estables y etiquetados para
 * revisión humana; nunca reemplaza la decisión editorial del usuario. `--frames`
 * permite sobrescribir manualmente cualquier plano antes de aprobar.
 *
 * Los planos individuales se capturan a <=0.5x PNG sin rótulos. La hoja
 * plan_contact_sheet.png se renderiza en Chromium como grilla HTML de 3
 * columnas (~1150 px) con la etiqueta debajo de cada imagen.
 *
 * Salida: renders/previews/plans/plan_XX_<name>.png + plan_contact_sheet.png
 *         + .contact_manifest.json (identidad de lo revisado; lo lee approve.js)
 *
 * Los artefactos se generan primero en un directorio de staging; los
 * anteriores no se tocan hasta que todas las capturas y la hoja nueva existen.
 * Este script es de la etapa contact: no habilita por sí solo ninguna etapa
 * posterior. La aprobación se registra con kit/approve.js --stage contact
 * después de que el usuario apruebe explícitamente la hoja.
 */
const puppeteer = require('puppeteer-core');
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');
const { arg, loadProject, computeHashes, browserPath, startRun, median, BROWSER_ARGS } = require('./project');
const approval = require('./approval');
const elements = require('./elements');
const { resolveContactSelection } = require('./contact-plans');

const project = loadProject();
const previewRoot = path.resolve(project.dir, arg('out', path.join(project.previewDir, 'plans')));
const requestedScale = parseFloat(arg('scale', '0.5'));
const scale = Math.max(0.1, Math.min(0.5, Number.isFinite(requestedScale) ? requestedScale : 0.5));
const outputWidth = Math.round(project.width * scale);
const outputHeight = Math.round(project.height * scale);

function contactManifestPath() {
  return path.join(previewRoot, '.contact_manifest.json');
}

function safePlanName(name) {
  return String(name).replace(/[^\w-]+/g, '_');
}

function planFileName(index, name) {
  return `plan_${String(index + 1).padStart(2, '0')}_${safePlanName(name)}.png`;
}

function escapeHtml(value) {
  return String(value === undefined || value === null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatTimestamp(frame, fps) {
  const msTotal = Math.max(0, Math.round((Number(frame) / fps) * 1000));
  const minutes = Math.floor(msTotal / 60000);
  const seconds = Math.floor((msTotal % 60000) / 1000);
  const millis = msTotal % 1000;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${String(millis).padStart(3, '0')}`;
}

function buildCaption(item, index) {
  const identityParts = [item.name, item.label, item.shot_id, item.act_id]
    .filter((value, i, all) => value !== undefined && value !== null && String(value).trim() !== '' && all.indexOf(value) === i)
    .map(String);
  const identity = identityParts.length ? identityParts.join(' / ') : String(item.name);
  const reason = item.reason || (index >= 0 ? 'manual' : '');
  return `#${String(index + 1).padStart(2, '0')} · frame ${String(Number(item.frame)).padStart(4, '0')} · ${formatTimestamp(item.frame, project.fps)} · ${identity} · ${reason}`;
}

function buildSheetHtml(planFiles) {
  const cards = planFiles.map((plan, index) => {
    const caption = buildCaption(plan.item, index);
    return `<figure class="card"><img src="${escapeHtml(pathToFileURL(plan.file).href)}" alt=""><figcaption>${escapeHtml(caption)}</figcaption></figure>`;
  }).join('\n');
  return `<!DOCTYPE html>
<html lang="es"><head><meta charset="utf-8"><style>
  *{box-sizing:border-box}
  html,body{margin:0;padding:0;background:#111111;color:#f2f2f2;font-family:Arial,'Helvetica Neue',sans-serif}
  .sheet{width:1150px;padding:16px}
  .grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px;align-items:start}
  .card{margin:0;background:#1b1b1b;border:1px solid #343434;display:flex;flex-direction:column}
  .card img{display:block;width:100%;height:auto;background:#000}
  figcaption{padding:8px 10px;font-size:13px;line-height:1.35;color:#e8e8e8;word-break:break-word}
</style></head>
<body><div class="sheet"><div class="grid">
${cards}
</div></div></body></html>`;
}

async function renderLabeledSheet(browser, planFiles, stagingDir, sheetPath) {
  const htmlPath = path.join(stagingDir, 'contact_sheet.html');
  fs.writeFileSync(htmlPath, buildSheetHtml(planFiles), 'utf8');
  const sheetPage = await browser.newPage();
  try {
    await sheetPage.setViewport({ width: 1150, height: 800, deviceScaleFactor: 1 });
    await sheetPage.goto(pathToFileURL(htmlPath).href, { waitUntil: 'load' });
    await sheetPage.evaluate(async () => {
      if (document.fonts && document.fonts.ready) await document.fonts.ready;
      const images = Array.from(document.images);
      await Promise.all(images.map(img => {
        if (img.complete && img.naturalWidth > 0) return Promise.resolve();
        return new Promise((resolve, reject) => {
          img.addEventListener('load', () => resolve(), { once: true });
          img.addEventListener('error', () => reject(new Error(`No se pudo cargar la imagen de la hoja: ${img.getAttribute('src') || ''}`)), { once: true });
        });
      }));
    });
    await sheetPage.screenshot({ path: sheetPath, type: 'png', fullPage: true });
    return sheetPath;
  } finally {
    try { await sheetPage.close(); } catch {}
  }
}

function writeManifestAtomic(manifest) {
  const target = contactManifestPath();
  const tmp = `${target}.tmp.${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  let lastErr = null;
  for (let attempt = 0; attempt < 12; attempt++) {
    try {
      fs.renameSync(tmp, target);
      return;
    } catch (error) {
      lastErr = error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
    }
  }
  try { fs.unlinkSync(tmp); } catch {}
  throw lastErr;
}

function removeOldArtifacts() {
  if (!fs.existsSync(previewRoot)) return;
  for (const name of fs.readdirSync(previewRoot)) {
    if (/^plan_\d+_.*\.png$/.test(name) || name === 'plan_contact_sheet.png' || name.startsWith('_tmp_')) {
      try { fs.unlinkSync(path.join(previewRoot, name)); } catch {}
    }
  }
  try { fs.unlinkSync(contactManifestPath()); } catch {}
}

function buildManifest({ frames, planFiles, sheetPath, hashes, selection }) {
  const plans = frames.map((item, i) => {
    const file = planFiles[i];
    const plan = {
      name: String(item.name),
      frame: Number(item.frame),
      file: path.basename(file),
      sha1: approval.sha1File(file)
    };
    if (item.reason !== undefined) plan.reason = String(item.reason);
    if (item.shot_id !== undefined) plan.shot_id = String(item.shot_id);
    if (item.act_id !== undefined) plan.act_id = String(item.act_id);
    if (item.label !== undefined) plan.label = String(item.label);
    return plan;
  });
  const sheetInfo = {
    file: path.basename(sheetPath),
    sha1: approval.sha1File(sheetPath),
    bytes: fs.statSync(sheetPath).size
  };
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
    selection_source: selection.source,
    config_frames_identity: approval.framesIdentityHash(approval.approvalFrames(project, null)),
    plans,
    sheet: sheetInfo
  };
  if (selection.selector_version) manifest.selector_version = selection.selector_version;
  if (selection.source === 'auto') manifest.max_auto_plans = selection.max_auto_plans;
  if (Array.isArray(selection.warnings) && selection.warnings.length) manifest.selection_warnings = selection.warnings;
  return manifest;
}

async function main() {
  if (!fs.existsSync(project.scenePath)) throw new Error(`No existe la escena: ${project.scenePath}`);
  const framesArg = arg('frames', null);
  const maxPlansArg = arg('max-plans', null);
  // Valida elements/rutas/subtítulos y la selección (incluido --max-plans)
  // antes de tocar el sistema de archivos o lanzar el navegador.
  const sceneData = elements.browserPayload(project);
  const selection = resolveContactSelection(project, {
    framesArg,
    maxAutoPlans: maxPlansArg !== null ? maxPlansArg : undefined
  });
  const frames = selection.frames;
  if (!frames.length) throw new Error('No hay planos válidos para el contact sheet (revisá approval_frames/--frames).');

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
  if (selection.source === 'auto') {
    console.log(`Selección automática (${selection.selector_version}): ${frames.length} plano(s) propuestos como puntos técnicos estables para revisión; no reemplazan el criterio editorial humano.`);
    console.log(`Para sobrescribir manualmente: node kit/contact.js --project ${approval.cliProjectPath(project)} --frames 0,240,... (o definí approval_frames en project.json).`);
  }
  for (const warning of selection.warnings || []) console.warn(`AVISO selección: ${warning}`);
  console.log(`Planos: ${frames.length} · layout ${project.width}x${project.height} · captura ${outputWidth}x${outputHeight} (scale ${scale})`);

  fs.mkdirSync(previewRoot, { recursive: true });
  const stagingDir = path.join(previewRoot, `.staging-${process.pid}-${Date.now()}`);
  fs.mkdirSync(stagingDir, { recursive: false });

  const evalMs = [];
  const shotMs = [];
  let browser = null;
  let outcomeError = null;
  let stagedPlans = null;
  let stagedSheet = null;
  let published = false;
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

    stagedPlans = [];
    for (let i = 0; i < frames.length; i++) {
      const item = frames[i];
      const fileName = planFileName(i, item.name);
      const stagingFile = path.join(stagingDir, fileName);
      const tEval = performance.now();
      await page.evaluate(n => window.renderFrame(n), item.frame);
      await page.evaluate(() => new Promise(r => requestAnimationFrame(r)));
      evalMs.push(performance.now() - tEval);
      const tShot = performance.now();
      await page.screenshot({ path: stagingFile, type: 'png' });
      shotMs.push(performance.now() - tShot);
      const caption = buildCaption(item, i);
      stagedPlans.push({ item, fileName, file: stagingFile, caption });
      run.set({ frames_rendered: stagedPlans.length });
      console.log(`${String(item.frame).padStart(5, '0')}  ${safePlanName(item.name)}  -> ${fileName}`);
    }
    await page.close();

    stagedSheet = path.join(stagingDir, 'plan_contact_sheet.png');
    await renderLabeledSheet(browser, stagedPlans, stagingDir, stagedSheet);
  } catch (error) {
    outcomeError = error;
  } finally {
    if (browser) { try { await browser.close(); } catch {} }
  }

  const medians = { eval_ms_median: median(evalMs), screenshot_ms_median: median(shotMs) };
  if (outcomeError) {
    try { fs.rmSync(stagingDir, { recursive: true, force: true }); } catch {}
    run.finish('error', { ...medians, exit_code: 1, error: outcomeError.message || String(outcomeError) });
    throw outcomeError;
  }
  if (!stagedSheet || !fs.existsSync(stagedSheet) || !fs.statSync(stagedSheet).size) {
    try { fs.rmSync(stagingDir, { recursive: true, force: true }); } catch {}
    const error = new Error('No se generó la hoja de contactos: sin hoja no se puede aprobar la etapa contact.');
    run.finish('error', { ...medians, exit_code: 1, error: error.message });
    throw error;
  }

  const finalPlanFiles = stagedPlans.map(plan => path.join(previewRoot, plan.fileName));
  const finalSheet = path.join(previewRoot, 'plan_contact_sheet.png');
  let manifest;
  try {
    removeOldArtifacts();
    for (const plan of stagedPlans) {
      fs.renameSync(plan.file, path.join(previewRoot, plan.fileName));
    }
    fs.renameSync(stagedSheet, finalSheet);
    published = true;
    manifest = buildManifest({
      frames,
      planFiles: finalPlanFiles,
      sheetPath: finalSheet,
      hashes,
      selection
    });
    writeManifestAtomic(manifest);
  } catch (error) {
    if (!published) {
      try { fs.rmSync(stagingDir, { recursive: true, force: true }); } catch {}
    }
    run.finish('error', { ...medians, exit_code: 1, error: error.message || String(error) });
    throw error;
  } finally {
    try { if (fs.existsSync(stagingDir)) fs.rmSync(stagingDir, { recursive: true, force: true }); } catch {}
  }

  run.finish('ok', medians);
  console.log(`\nContact sheet: ${path.relative(process.cwd(), finalSheet)}`);
  console.log(`Registro: ${path.relative(process.cwd(), contactManifestPath())}`);
  console.log('\nMostrá la hoja al usuario y pedile aprobación explícita de la dirección visual.');
  console.log(`Después: node kit/approve.js --project ${approval.cliProjectPath(project)} --stage contact`);
}

main().catch(err => { console.error(err.message || err); process.exit(1); });
