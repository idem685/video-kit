#!/usr/bin/env node
/**
 * Validación de determinismo sin capturas PNG.
 *
 * Compara el estado calculado de cada frame entre dos pasadas:
 *   1) orden secuencial;
 *   2) orden aleatorio (semilla fija).
 *
 * El estado es window.__frameState() si la escena lo expone; si no, el HTML
 * del contenedor #stage (o body). No escribe imágenes en disco.
 *
 * Uso:
 *   node kit/check-determinism.js --project projects/mi-video
 *   node kit/check-determinism.js --project projects/mi-video --samples 750
 *   node kit/check-determinism.js --project projects/mi-video --from 0 --to 300
 */
const puppeteer = require('puppeteer-core');
const path = require('path');
const crypto = require('crypto');
const { pathToFileURL } = require('url');
const { arg, loadProject, computeHashes, browserPath, startRun, median, BROWSER_ARGS } = require('./project');
const elements = require('./elements');

const project = loadProject();
const from = Math.max(0, parseInt(arg('from', '0'), 10));
const to = Math.min(project.frames, parseInt(arg('to', String(project.frames)), 10));
const requestedSamples = parseInt(arg('samples', '0'), 10);
const seed = parseInt(arg('seed', '12345'), 10);

function selectedFrames() {
  const all = [];
  for (let f = from; f < to; f++) all.push(f);
  if (!requestedSamples || requestedSamples >= all.length) return all;
  const count = Math.max(2, requestedSamples);
  const step = (all.length - 1) / (count - 1);
  const picked = new Set();
  for (let i = 0; i < count; i++) picked.add(all[Math.round(i * step)]);
  return [...picked].sort((a, b) => a - b);
}

function mulberry32(initial) {
  let a = initial >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle(items, random) {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

async function openPage(browser, run, sceneData) {
  const page = await browser.newPage();
  await page.setViewport({ width: project.width, height: project.height, deviceScaleFactor: 1 });
  await elements.attachSceneData(page, project, sceneData);
  const tReady = performance.now();
  await page.goto(pathToFileURL(project.scenePath).href, { waitUntil: 'networkidle0' });
  await elements.waitSceneElements(page);
  await page.waitForFunction('window.__ready === true', { timeout: 30000 });
  await page.evaluate(() => document.fonts.ready);
  const readyMs = Math.round(performance.now() - tReady);
  if (run && run.page_ready_ms === null) run.set({ page_ready_ms: readyMs });
  return page;
}

async function frameState(page, frame) {
  await page.evaluate(n => {
    window.renderFrame(n);
    return new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  }, frame);
  return page.evaluate(() => {
    if (typeof window.__frameState === 'function') {
      const value = window.__frameState();
      return typeof value === 'string' ? value : JSON.stringify(value);
    }
    const root = document.getElementById('stage') || document.body;
    return root.outerHTML;
  });
}

function digest(state) {
  return crypto.createHash('sha1').update(state).digest('hex');
}

async function runPass(browser, order, label, run, evalMs, sceneData) {
  const page = await openPage(browser, run, sceneData);
  const states = new Map();
  let count = 0;
  for (const frame of order) {
    const tEval = performance.now();
    const state = await frameState(page, frame);
    evalMs.push(performance.now() - tEval);
    states.set(frame, digest(state));
    count++;
    if (count % 100 === 0) console.log(`  ${label}: ${count}/${order.length}`);
  }
  await page.close();
  return states;
}

async function main() {
  if (from >= to) throw new Error('Rango inválido: --from debe ser menor que --to.');
  if (!require('fs').existsSync(project.scenePath)) throw new Error(`No existe la escena: ${project.scenePath}`);

  // Mismos datos y misma hidratación que render.js y contact.js.
  const sceneData = elements.browserPayload(project);

  const frames = selectedFrames();
  const random = mulberry32(seed);
  const shuffled = shuffle(frames, random);

  console.log(`Determinismo — ${project.config.name}`);
  console.log(`  ${frames.length} frame(s) · ${project.width}x${project.height} · sin capturas PNG · seed ${seed}`);

  const run = startRun(project, 'check-determinism', {
    frames_total: frames.length,
    workers: 1
  });
  const hashes = computeHashes(project, {});
  run.set({ visual_hash: hashes.visual_hash, config_hash: hashes.config_hash });
  const evalMs = [];
  let browser = null;
  let sequential;
  let randomPass;
  try {
    const tLaunch = performance.now();
    browser = await puppeteer.launch({
      executablePath: browserPath(project),
      headless: 'new',
      args: BROWSER_ARGS
    });
    run.set({ browser_launch_ms: Math.round(performance.now() - tLaunch) });
    sequential = await runPass(browser, frames, 'secuencial', run, evalMs, sceneData);
    randomPass = await runPass(browser, shuffled, 'aleatorio', run, evalMs, sceneData);
  } catch (err) {
    run.finish('error', { eval_ms_median: median(evalMs), exit_code: 1, error: err.message || String(err) });
    throw err;
  } finally {
    if (browser) { try { await browser.close(); } catch {} }
  }

  const mismatches = frames.filter(frame => sequential.get(frame) !== randomPass.get(frame));

  if (mismatches.length) {
    console.log(`\n  ERROR: ${mismatches.length}/${frames.length} frame(s) no deterministas.`);
    for (const frame of mismatches.slice(0, 10)) {
      console.log(`   - frame ${frame}: ${sequential.get(frame)} != ${randomPass.get(frame)}`);
    }
    run.finish('error', {
      eval_ms_median: median(evalMs),
      exit_code: 1,
      error: `${mismatches.length}/${frames.length} frame(s) no deterministas`
    });
    process.exit(1);
  }

  run.finish('ok', { eval_ms_median: median(evalMs) });
  console.log(`\n  OK: ${frames.length}/${frames.length} hashes coinciden entre orden secuencial y aleatorio.`);
}

main().catch(error => { console.error(error.message || error); process.exit(1); });
