/**
 * Elementos compartidos (__ELEMENTS__): pruebas de integración en proyecto temporal.
 *
 * Cubre: texto compartido, imagen compartida, rutas, subtítulos, lint, caché,
 * aprobaciones, consistencia render/contact/check-determinism y regresión.
 * No toca projects/: todo se crea en un directorio temporal.
 */
const { test, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'videokit-elements-'));
const KIT = name => path.join(ROOT, 'kit', name);
const FFMPEG = fs.existsSync(path.join(ROOT, 'tools', 'ffmpeg.exe'))
  ? path.join(ROOT, 'tools', 'ffmpeg.exe')
  : (process.env.FFMPEG || 'ffmpeg');
const puppeteer = require(path.join(ROOT, 'node_modules', 'puppeteer-core'));
const projectLib = require(KIT('project.js'));
const elementsLib = require(KIT('elements.js'));

function runScript(name, args = []) {
  const result = spawnSync(process.execPath, [KIT(name), ...args], { encoding: 'utf8', cwd: ROOT });
  return { status: result.status, output: `${result.stdout || ''}${result.stderr || ''}` };
}

function sha1File(file) {
  return crypto.createHash('sha1').update(fs.readFileSync(file)).digest('hex');
}

function makeSolidPng(file, color) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const result = spawnSync(FFMPEG, [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', `color=c=${color}:s=540x960`,
    '-frames:v', '1', file
  ], { encoding: 'utf8' });
  assert.strictEqual(result.status, 0, result.stderr);
}

function loadConfig(dir) {
  return JSON.parse(fs.readFileSync(path.join(dir, 'project.json'), 'utf8'));
}
function saveConfig(dir, config) {
  fs.writeFileSync(path.join(dir, 'project.json'), JSON.stringify(config, null, 2) + '\n');
}

const SCENE_HTML = `<!DOCTYPE html>
<html lang="es"><head><meta charset="utf-8"><style>
  html,body{margin:0;padding:0;background:#101014;color:#f2f2f0;overflow:hidden}
  #stage{position:relative;width:100vw;height:100vh;padding:10vmin 8vmin;box-sizing:border-box}
  h1,h2,.t3{font-family:Arial,sans-serif;line-height:1;margin:0 0 2vmin}
  h1{font-size:12vmin}
  h2{font-size:8vmin;color:#ffcc00}
  .t3{display:block;font-size:5vmin}
  .photos{display:flex;gap:2vmin;margin-top:3vmin}
  .photos img{width:27vmin;height:34vmin;object-fit:cover;border:1px solid #444}
  #sub{position:absolute;left:8vmin;right:8vmin;bottom:9vmin;font:4vmin/1.3 Arial,sans-serif;text-align:center}
</style></head>
<body><div id="stage">
  <h1 data-el="main_title"></h1>
  <h2 data-el="main_title"></h2>
  <span class="t3" data-el="main_title"></span>
  <div class="photos">
    <img data-el="case_photo" style="object-position:20% 30%;opacity:.9;transform:rotate(-2deg)">
    <img data-el="case_photo" style="object-position:70% 20%;opacity:.75;transform:scale(.9)">
    <img data-el="case_photo" style="object-position:50% 80%;opacity:.6;filter:grayscale(1)">
  </div>
  <div id="sub"></div>
</div>
<script>
(function(){
  var timeline = window.__TIMELINE__ || {};
  var subs = Array.isArray(timeline.subtitles) ? timeline.subtitles : [];
  var total = (window.__PROJECT__ && window.__PROJECT__.total_frames) || 30;
  if (!window.__ELEMENTS__ || !window.__ELEMENTS__.main_title || !window.__ELEMENTS__.case_photo) {
    window.renderFrame = function(){ throw new Error('elements no inyectados en la escena'); };
    window.__ready = true;
    return;
  }
  var subEl = document.getElementById('sub');
  window.renderFrame = function(n){
    var frame = Math.max(0, Math.min(total - 1, Math.round(Number(n) || 0)));
    var cue = subs.find(function(c){ return frame >= c.start && frame < c.end; });
    subEl.textContent = cue ? cue.lines.join(' | ') : '';
  };
  window.renderFrame(0);
  window.__ready = true;
})();
</script></body></html>
`;

const TIMELINE = {
  version: 'v1',
  fps: 30,
  duration_sec: 1,
  total_frames: 30,
  subtitles: [
    { start: 0, end: 10, lines: [{ el: 'subject_name' }, 'dice algo'] },
    { start: 10, end: 20, lines: ['Literal', { el: 'subject_name' }] },
    { start: 20, end: 30, lines: [{ el: 'subject_name' }] }
  ]
};

function createFixture(name) {
  const dir = path.join(TMP, name);
  for (const sub of ['scene', 'assets', 'renders/frames', 'renders/previews', 'renders/entrega', 'renders/qc']) {
    fs.mkdirSync(path.join(dir, sub), { recursive: true });
  }
  makeSolidPng(path.join(dir, 'assets', 'foto-caso.png'), '0xCC2222');
  makeSolidPng(path.join(dir, 'assets', 'foto-alt.png'), '0x2244CC');
  fs.writeFileSync(path.join(dir, 'scene', 'index.html'), SCENE_HTML);
  fs.writeFileSync(path.join(dir, 'timeline.json'), JSON.stringify(TIMELINE, null, 2) + '\n');
  const config = {
    name,
    title: 'Elementos Demo',
    width: 1080,
    height: 1920,
    fps: 30,
    duration_sec: 1,
    total_frames: 30,
    accent: '#ffcc00',
    scene: 'scene/index.html',
    timeline: 'timeline.json',
    elements: {
      main_title: { type: 'text', value: 'TITULO COMPARTIDO' },
      subject_name: { type: 'text', value: 'Nombre Compartido' },
      case_photo: { type: 'image', src: 'assets/foto-caso.png', alt: 'Foto del caso' }
    },
    approval_frames: [
      { name: 'inicio', frame: 0 },
      { name: 'medio', frame: 3 },
      { name: 'cierre', frame: 5 }
    ],
    content: {
      kicker: '', subtitle: '',
      lines: ['Primera línea de contenido', 'Segunda línea de contenido', 'Tercera línea de contenido'],
      closeKicker: '', close: 'FIN', disclaimer: ''
    },
    paths: {
      frames: 'renders/frames',
      previews: 'renders/previews',
      delivery: 'renders/entrega',
      qc: 'renders/qc'
    },
    outputs: { video: `renders/entrega/${name}.mp4` },
    audio: { mix: '' },
    tools: {}
  };
  saveConfig(dir, config);
  return dir;
}

async function openScene(projectDir) {
  const proj = projectLib.loadProject(projectDir);
  const payload = elementsLib.browserPayload(proj);
  const browser = await puppeteer.launch({
    executablePath: projectLib.browserPath(proj),
    headless: 'new',
    args: projectLib.BROWSER_ARGS
  });
  const page = await browser.newPage();
  await page.setViewport({ width: proj.width, height: proj.height, deviceScaleFactor: 0.5 });
  await elementsLib.attachSceneData(page, proj, payload);
  await page.goto(pathToFileURL(proj.scenePath).href, { waitUntil: 'networkidle0' });
  await elementsLib.waitSceneElements(page);
  await page.waitForFunction('window.__ready === true', { timeout: 15000 });
  await page.evaluate(() => document.fonts.ready);
  return { browser, page, proj, payload };
}

async function inspectScene(projectDir, frames = [0]) {
  const { browser, page } = await openScene(projectDir);
  try {
    return await page.evaluate((frameList) => {
      const textNodes = Array.from(document.querySelectorAll('[data-el="main_title"]'));
      const images = Array.from(document.querySelectorAll('img[data-el="case_photo"]'));
      const sub = {};
      for (const f of frameList) {
        window.renderFrame(f);
        sub[f] = document.getElementById('sub').textContent;
      }
      return {
        texts: textNodes.map(node => node.textContent),
        textStyles: textNodes.map(node => {
          const cs = getComputedStyle(node);
          return `${cs.fontSize}|${cs.color}|${cs.display}`;
        }),
        elements: window.__ELEMENTS__,
        images: images.map(img => ({
          src: img.getAttribute('src'),
          alt: img.getAttribute('alt'),
          naturalWidth: img.naturalWidth,
          naturalHeight: img.naturalHeight,
          inlineStyle: img.getAttribute('style'),
          objectPosition: getComputedStyle(img).objectPosition,
          opacity: getComputedStyle(img).opacity,
          filter: getComputedStyle(img).filter,
          transform: getComputedStyle(img).transform
        })),
        subtitles: sub,
        timeline: window.__TIMELINE__
      };
    }, frames);
  } finally {
    await browser.close();
  }
}

const proj = createFixture('el-demo');

after(() => fs.rmSync(TMP, { recursive: true, force: true }));

// ---------------------------------------------------------------------------
// Prueba 1 y 4 — texto compartido y subtítulos
// ---------------------------------------------------------------------------
test('Prueba 1/4: texto compartido en 3 apariciones y subtítulos referenciados', async () => {
  const timelineBefore = sha1File(path.join(proj, 'timeline.json'));
  let state = await inspectScene(proj, [0, 15, 25]);
  assert.deepStrictEqual(state.texts, ['TITULO COMPARTIDO', 'TITULO COMPARTIDO', 'TITULO COMPARTIDO']);
  assert.strictEqual(state.subtitles[0], 'Nombre Compartido | dice algo');
  assert.strictEqual(state.subtitles[15], 'Literal | Nombre Compartido');
  assert.strictEqual(state.subtitles[25], 'Nombre Compartido');
  const stylesBefore = state.textStyles;

  const config = loadConfig(proj);
  config.elements.main_title.value = 'NUEVO TITULO';
  config.elements.subject_name.value = 'Otro Nombre';
  saveConfig(proj, config);

  state = await inspectScene(proj, [0, 15, 25]);
  assert.deepStrictEqual(state.texts, ['NUEVO TITULO', 'NUEVO TITULO', 'NUEVO TITULO']);
  assert.strictEqual(state.subtitles[0], 'Otro Nombre | dice algo');
  assert.strictEqual(state.subtitles[15], 'Literal | Otro Nombre');
  assert.strictEqual(state.subtitles[25], 'Otro Nombre');
  assert.deepStrictEqual(state.textStyles, stylesBefore, 'los estilos particulares no deben cambiar');
  assert.strictEqual(sha1File(path.join(proj, 'timeline.json')), timelineBefore, 'la timeline original no se modifica');
  assert.deepStrictEqual(state.timeline.subtitles.map(c => [c.start, c.end]), [[0, 10], [10, 20], [20, 30]]);

  // restaurar
  config.elements.main_title.value = 'TITULO COMPARTIDO';
  config.elements.subject_name.value = 'Nombre Compartido';
  saveConfig(proj, config);
});

// ---------------------------------------------------------------------------
// Prueba 2 — imagen compartida
// ---------------------------------------------------------------------------
test('Prueba 2: imagen compartida en 3 planos con estilos particulares intactos', async () => {
  const before = await inspectScene(proj, [0]);
  assert.strictEqual(before.images.length, 3);
  for (const img of before.images) {
    assert.ok(img.src.startsWith('file:///') && img.src.endsWith('/assets/foto-caso.png'), img.src);
    assert.strictEqual(img.naturalWidth, 540);
    assert.strictEqual(img.alt, 'Foto del caso');
  }

  const photo = path.join(proj, 'assets', 'foto-caso.png');
  const originalBytes = fs.readFileSync(photo);
  fs.copyFileSync(path.join(proj, 'assets', 'foto-alt.png'), photo);

  const afterChange = await inspectScene(proj, [0]);
  assert.deepStrictEqual(afterChange.images.map(i => i.inlineStyle), before.images.map(i => i.inlineStyle));
  assert.deepStrictEqual(afterChange.images.map(i => i.objectPosition), before.images.map(i => i.objectPosition));
  assert.deepStrictEqual(afterChange.images.map(i => i.opacity), before.images.map(i => i.opacity));
  assert.deepStrictEqual(afterChange.images.map(i => i.filter), before.images.map(i => i.filter));
  assert.deepStrictEqual(afterChange.images.map(i => i.transform), before.images.map(i => i.transform));
  assert.ok(afterChange.images.every(i => i.src.endsWith('/assets/foto-caso.png')));
  // dejar el fixture como estaba
  fs.writeFileSync(photo, originalBytes);
});

// ---------------------------------------------------------------------------
// Prueba 3 — resolución de rutas (válida, inexistente, escape)
// ---------------------------------------------------------------------------
test('Prueba 3: rutas relativas a la raíz, recurso inexistente y escape del proyecto', async () => {
  const state = await inspectScene(proj, [0]);
  const expectedUrl = pathToFileURL(path.join(proj, 'assets', 'foto-caso.png')).href;
  assert.strictEqual(state.elements.case_photo.src, expectedUrl);
  assert.strictEqual(state.images[0].src, expectedUrl);

  const config = loadConfig(proj);

  config.elements.case_photo.src = 'assets/no-existe.png';
  saveConfig(proj, config);
  for (const [script, args] of [
    ['render.js', ['--project', proj, '--profile', 'explore', '--from', '0', '--to', '1', '--scale', '0.5']],
    ['contact.js', ['--project', proj]],
    ['check-determinism.js', ['--project', proj, '--samples', '2']]
  ]) {
    const result = runScript(script, args);
    assert.strictEqual(result.status, 1, `${script}: ${result.output}`);
    assert.match(result.output, /elements\.case_photo/);
    assert.match(result.output, /no existe/);
  }

  // ruta que intenta escapar del proyecto (aunque el archivo exista afuera)
  fs.writeFileSync(path.join(TMP, 'fuera.png'), 'x');
  config.elements.case_photo.src = '../fuera.png';
  saveConfig(proj, config);
  for (const [script, args] of [
    ['render.js', ['--project', proj, '--profile', 'explore', '--from', '0', '--to', '1', '--scale', '0.5']],
    ['contact.js', ['--project', proj]],
    ['check-determinism.js', ['--project', proj, '--samples', '2']]
  ]) {
    const result = runScript(script, args);
    assert.strictEqual(result.status, 1, `${script}: ${result.output}`);
    assert.match(result.output, /sale del directorio del proyecto/);
  }
  // ruta absoluta o URL tampoco se aceptan
  config.elements.case_photo.src = '/etc/passwd';
  saveConfig(proj, config);
  assert.strictEqual(elementsLib.validateElements(proj, config).ok, false);
  config.elements.case_photo.src = 'https://example.com/foto.png';
  assert.strictEqual(elementsLib.validateElements(proj, config).ok, false);

  config.elements.case_photo.src = 'assets/foto-caso.png';
  saveConfig(proj, config);
});

// ---------------------------------------------------------------------------
// Prueba 5 — validación con lint-scenes.js
// ---------------------------------------------------------------------------
test('Prueba 5: lint detecta data-el inexistente, tipo incompatible, imagen faltante y ref de subtítulo inválida', () => {
  const dir = createFixture('el-lint');
  const sceneFile = path.join(dir, 'scene', 'index.html');
  const originalScene = fs.readFileSync(sceneFile, 'utf8');
  const originalConfig = loadConfig(dir);

  // estado válido
  let result = runScript('lint-scenes.js', ['--project', dir]);
  assert.strictEqual(result.status, 0, result.output);

  // a) data-el inexistente
  fs.writeFileSync(sceneFile, originalScene.replace('<span class="t3" data-el="main_title"></span>', '<span class="t3" data-el="fantasma"></span>'));
  result = runScript('lint-scenes.js', ['--project', dir]);
  assert.strictEqual(result.status, 1);
  assert.match(result.output, /data-el="fantasma".*no existe/);
  fs.writeFileSync(sceneFile, originalScene);

  // b) tipo incorrecto: image sobre div y text sobre img
  fs.writeFileSync(sceneFile, originalScene
    .replace('<div id="sub"></div>', '<div id="sub" data-el="case_photo"></div>')
    .replace('<h2 data-el="main_title"></h2>', '<img data-el="main_title">'));
  result = runScript('lint-scenes.js', ['--project', dir]);
  assert.strictEqual(result.status, 1);
  assert.match(result.output, /data-el="case_photo".*tipo image.*<div>/);
  assert.match(result.output, /data-el="main_title".*tipo text.*<img>/);
  fs.writeFileSync(sceneFile, originalScene);

  // c) text sobre contenedor con hijos HTML
  fs.writeFileSync(sceneFile, originalScene.replace('<span class="t3" data-el="main_title"></span>', '<span class="t3" data-el="main_title"><b>x</b></span>'));
  result = runScript('lint-scenes.js', ['--project', dir]);
  assert.strictEqual(result.status, 1);
  assert.match(result.output, /data-el="main_title".*hijos HTML/);
  fs.writeFileSync(sceneFile, originalScene);

  // d) recurso de imagen inexistente
  const cfg = loadConfig(dir);
  cfg.elements.case_photo.src = 'assets/missing.png';
  saveConfig(dir, cfg);
  result = runScript('lint-scenes.js', ['--project', dir]);
  assert.strictEqual(result.status, 1);
  assert.match(result.output, /elements\.case_photo.*no existe/);
  cfg.elements.case_photo.src = originalConfig.elements.case_photo.src;
  saveConfig(dir, cfg);

  // e) referencia de subtítulo inexistente y de tipo incorrecto
  const timeline = JSON.parse(fs.readFileSync(path.join(dir, 'timeline.json'), 'utf8'));
  timeline.subtitles[0].lines[0] = { el: 'no_existe' };
  timeline.subtitles[1].lines[1] = { el: 'case_photo' };
  fs.writeFileSync(path.join(dir, 'timeline.json'), JSON.stringify(timeline, null, 2));
  result = runScript('lint-scenes.js', ['--project', dir]);
  assert.strictEqual(result.status, 1);
  assert.match(result.output, /subtitles\[0\]\.lines\[0\].*"no_existe" inexistente/);
  assert.match(result.output, /subtitles\[1\]\.lines\[1\].*"case_photo".*tipo text/);

  // f) no utilizado = advertencia, no error
  const dirWarn = createFixture('el-lint-warn');
  const cfgWarn = loadConfig(dirWarn);
  cfgWarn.elements.sin_uso = { type: 'text', value: 'Nadie me usa' };
  saveConfig(dirWarn, cfgWarn);
  result = runScript('lint-scenes.js', ['--project', dirWarn]);
  assert.strictEqual(result.status, 0, result.output);
  assert.match(result.output, /AVISO.*elements\.sin_uso.*no utilizado/);
});

// ---------------------------------------------------------------------------
// Prueba 8 y 9 (parte) — consistencia entre scripts
// ---------------------------------------------------------------------------
test('Prueba 8: contact, render y check-determinism comparten datos y producen lo mismo', () => {
  const contact = runScript('contact.js', ['--project', proj]);
  assert.strictEqual(contact.status, 0, contact.output);
  const render = runScript('render.js', ['--project', proj, '--profile', 'explore', '--from', '0', '--to', '6', '--scale', '0.5', '--format', 'png']);
  assert.strictEqual(render.status, 0, render.output);
  const determinism = runScript('check-determinism.js', ['--project', proj, '--samples', '6']);
  assert.strictEqual(determinism.status, 0, determinism.output);
  assert.match(determinism.output, /6\/6 hashes coinciden/);

  const plansDir = path.join(proj, 'renders', 'previews', 'plans');
  const framesDir = path.join(proj, 'renders', 'frames', 'explore_540x960');
  const plans = fs.readdirSync(plansDir).filter(name => /^plan_\d+_.*\.png$/.test(name)).sort();
  assert.strictEqual(plans.length, 3);
  const frameFor = [0, 3, 5];
  plans.forEach((plan, i) => {
    const a = sha1File(path.join(plansDir, plan));
    const b = sha1File(path.join(framesDir, `f_${String(frameFor[i]).padStart(5, '0')}.png`));
    assert.strictEqual(a, b, `contact ${plan} y render frame ${frameFor[i]} deben ser idénticos`);
  });
});

// ---------------------------------------------------------------------------
// Prueba 6 — caché y hashes
// ---------------------------------------------------------------------------
test('Prueba 6: cambiar texto o imagen de elements cambia visual_hash/render_key e invalida la caché', () => {
  const project = projectLib.loadProject(proj);
  const base = projectLib.computeHashes(project, { scale: 0.5, format: 'png' });
  const manifestPath = path.join(proj, 'renders', 'frames', 'explore_540x960', '.render_manifest.json');
  const runsPath = path.join(proj, 'renders', 'runs.jsonl');
  const lastRun = () => JSON.parse(fs.readFileSync(runsPath, 'utf8').trim().split('\n').pop());

  // caché caliente: mismo estado → 0 frames renderizados
  let r = runScript('render.js', ['--project', proj, '--profile', 'explore', '--from', '0', '--to', '6', '--scale', '0.5', '--format', 'png']);
  assert.strictEqual(r.status, 0, r.output);
  assert.strictEqual(lastRun().frames_rendered, 0);
  const manifest0 = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  assert.strictEqual(manifest0.render_key, base.render_key);

  // cambio de texto
  const cfg = loadConfig(proj);
  cfg.elements.main_title.value = 'TEXTO CAMBIADO';
  saveConfig(proj, cfg);
  const textHash = projectLib.computeHashes(projectLib.loadProject(proj), { scale: 0.5, format: 'png' });
  assert.notStrictEqual(textHash.visual_hash, base.visual_hash);
  assert.notStrictEqual(textHash.render_key, base.render_key);
  r = runScript('render.js', ['--project', proj, '--profile', 'explore', '--from', '0', '--to', '6', '--scale', '0.5', '--format', 'png']);
  assert.strictEqual(r.status, 0, r.output);
  assert.strictEqual(lastRun().frames_rendered, 6, 'no debe reutilizar frames con otro visual_hash');
  const manifest1 = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  assert.strictEqual(manifest1.render_key, textHash.render_key);
  assert.notStrictEqual(manifest1.render_key, manifest0.render_key);

  // cambio de imagen (mismo src, distinto contenido)
  fs.copyFileSync(path.join(proj, 'assets', 'foto-alt.png'), path.join(proj, 'assets', 'foto-caso.png'));
  const imgHash = projectLib.computeHashes(projectLib.loadProject(proj), { scale: 0.5, format: 'png' });
  assert.notStrictEqual(imgHash.visual_hash, textHash.visual_hash);
  assert.notStrictEqual(imgHash.render_key, textHash.render_key);
  r = runScript('render.js', ['--project', proj, '--profile', 'explore', '--from', '0', '--to', '6', '--scale', '0.5', '--format', 'png']);
  assert.strictEqual(r.status, 0, r.output);
  assert.strictEqual(lastRun().frames_rendered, 6, 'no debe reutilizar frames con otra imagen');
  const manifest2 = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  assert.strictEqual(manifest2.render_key, imgHash.render_key);

  // restaurar estado visual original
  cfg.elements.main_title.value = 'TITULO COMPARTIDO';
  saveConfig(proj, cfg);
  fs.copyFileSync(path.join(proj, 'assets', 'foto-alt.png'), path.join(proj, 'assets', 'foto-caso.png'));
  // restaurar el contenido rojo original regenerándolo
  makeSolidPng(path.join(proj, 'assets', 'foto-caso.png'), '0xCC2222');
  // limpiar artefactos del exploración para no arrastrar caché de pruebas
  fs.rmSync(path.join(proj, 'renders', 'frames', 'explore_540x960'), { recursive: true, force: true });
  fs.rmSync(path.join(proj, 'renders', 'previews', 'plans'), { recursive: true, force: true });
  fs.rmSync(path.join(proj, 'renders', '.approval.json'), { force: true });
});

// ---------------------------------------------------------------------------
// Prueba 7 — aprobaciones
// ---------------------------------------------------------------------------
test('Prueba 7: cambiar un element invalida las aprobaciones de Contact y Draft', () => {
  let r = runScript('contact.js', ['--project', proj]);
  assert.strictEqual(r.status, 0, r.output);
  r = runScript('approve.js', ['--project', proj, '--stage', 'contact']);
  assert.strictEqual(r.status, 0, r.output);
  r = runScript('render.js', ['--project', proj, '--profile', 'draft', '--format', 'jpeg']);
  assert.strictEqual(r.status, 0, r.output);
  r = runScript('encode.js', ['--project', proj, '--profile', 'draft', '--ext', 'jpg']);
  assert.strictEqual(r.status, 0, r.output);
  r = runScript('approve.js', ['--project', proj, '--stage', 'draft']);
  assert.strictEqual(r.status, 0, r.output);
  assert.strictEqual(runScript('approve.js', ['--project', proj, '--stage', 'contact', '--check']).status, 0);
  assert.strictEqual(runScript('approve.js', ['--project', proj, '--stage', 'draft', '--check']).status, 0);

  const cfg = loadConfig(proj);
  cfg.elements.main_title.value = 'CAMBIO POSTERIOR';
  saveConfig(proj, cfg);

  r = runScript('approve.js', ['--project', proj, '--stage', 'contact', '--check']);
  assert.strictEqual(r.status, 1, r.output);
  assert.match(r.output, /contact.*caducó|camb/i);
  r = runScript('approve.js', ['--project', proj, '--stage', 'draft', '--check']);
  assert.strictEqual(r.status, 1, r.output);
  r = runScript('render.js', ['--project', proj, '--profile', 'master']);
  assert.strictEqual(r.status, 1, r.output);
  assert.match(r.output, /GATE/);
});

// ---------------------------------------------------------------------------
// Prueba 9 — regresión: proyecto sin elements + mismo contenido contact/render
// ---------------------------------------------------------------------------
test('Prueba 9: proyecto sin elements conserva hash, render, contact y determinismo', () => {
  const dir = path.join(TMP, 'legacy-demo');
  for (const sub of ['scene', 'renders/frames', 'renders/previews', 'renders/entrega', 'renders/qc']) {
    fs.mkdirSync(path.join(dir, sub), { recursive: true });
  }
  fs.cpSync(path.join(ROOT, 'projects', 'demo-vertical', 'scene'), path.join(dir, 'scene'), { recursive: true });
  const legacyConfig = JSON.parse(fs.readFileSync(path.join(ROOT, 'projects', 'demo-vertical', 'project.json'), 'utf8'));
  legacyConfig.name = 'legacy-demo';
  legacyConfig.outputs = { video: 'renders/entrega/legacy-demo.mp4' };
  delete legacyConfig.elements;
  fs.writeFileSync(path.join(dir, 'project.json'), JSON.stringify(legacyConfig, null, 2) + '\n');

  const project = projectLib.loadProject(dir);
  const hashes = projectLib.computeHashes(project, {});
  // fórmula histórica (sin término elements)
  const visualConfig = cfg => {
    const out = {};
    for (const key of Object.keys(cfg || {}).sort()) {
      if (['audio', 'approval_frames', 'paths', 'outputs', 'tools', 'browser'].includes(key)) continue;
      out[key] = cfg[key];
    }
    return out;
  };
  const legacyHash = crypto.createHash('sha1').update([
    projectLib.fingerprintDir(project.sceneDir),
    projectLib.fingerprintDir(project.assetsDir),
    JSON.stringify(visualConfig(project.config)),
    JSON.stringify(project.timeline || null)
  ].join('|')).digest('hex');
  assert.strictEqual(hashes.visual_hash, legacyHash, 'sin elements el visual_hash debe ser idéntico al histórico');

  let r = runScript('contact.js', ['--project', dir]);
  assert.strictEqual(r.status, 0, r.output);
  r = runScript('render.js', ['--project', dir, '--profile', 'explore', '--from', '0', '--to', '6', '--scale', '0.5', '--format', 'png']);
  assert.strictEqual(r.status, 0, r.output);
  r = runScript('check-determinism.js', ['--project', dir, '--samples', '4']);
  assert.strictEqual(r.status, 0, r.output);
  r = runScript('lint-scenes.js', ['--project', dir]);
  assert.strictEqual(r.status, 0, r.output);

  // contact y render muestran lo mismo (frame 0)
  const plan = path.join(dir, 'renders', 'previews', 'plans', 'plan_01_inicio.png');
  const frame = path.join(dir, 'renders', 'frames', 'explore_540x960', 'f_00000.png');
  assert.strictEqual(sha1File(plan), sha1File(frame));
});
