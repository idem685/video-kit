/**
 * Regresiones de gates de aprobación:
 *  - Bug 1: encode master valida la mezcla efectivamente resuelta (incluido --audio)
 *    contra la aprobada en el draft.
 *  - Bug 2: contact --frames se puede aprobar sobre la selección mostrada y sigue
 *    validando integridad, configuración de planos y cambios visuales.
 *
 * Todo se ejecuta en fixtures temporales aislados; no toca projects/.
 */
const { test, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'videokit-gates-'));
const KIT = name => path.join(ROOT, 'kit', name);
const FFMPEG = fs.existsSync(path.join(ROOT, 'tools', 'ffmpeg.exe'))
  ? path.join(ROOT, 'tools', 'ffmpeg.exe')
  : (process.env.FFMPEG || 'ffmpeg');
const approvalLib = require(KIT('approval.js'));

function runScript(name, args = []) {
  const result = spawnSync(process.execPath, [KIT(name), ...args], { encoding: 'utf8', cwd: ROOT });
  return { status: result.status, output: `${result.stdout || ''}${result.stderr || ''}` };
}

function runOk(name, args = []) {
  const result = runScript(name, args);
  assert.strictEqual(result.status, 0, `${name} ${args.join(' ')}\n${result.output}`);
  return result;
}

function loadConfig(dir) {
  return JSON.parse(fs.readFileSync(path.join(dir, 'project.json'), 'utf8'));
}

function saveConfig(dir, config) {
  fs.writeFileSync(path.join(dir, 'project.json'), JSON.stringify(config, null, 2) + '\n');
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function makeWav(file, frequency) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const result = spawnSync(FFMPEG, [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', `sine=frequency=${frequency}:duration=0.4`,
    '-ar', '48000', '-ac', '2', '-c:a', 'pcm_s16le', file
  ], { encoding: 'utf8' });
  assert.strictEqual(result.status, 0, result.stderr);
}

const SCENE_HTML = `<!DOCTYPE html>
<html lang="es"><head><meta charset="utf-8"><style>
  html,body{margin:0;padding:0;width:100vw;height:100vh;overflow:hidden;background:#141414}
  #stage{position:relative;width:100vw;height:100vh}
  #label{position:absolute;left:8vmin;top:8vmin;font:8vmin/1 Arial,sans-serif;color:#f4f2ed}
  #bar{position:absolute;left:8vmin;bottom:10vmin;height:2vmin;background:#c8102e}
</style></head>
<body><div id="stage"><div id="label"></div><div id="bar"></div></div>
<script>
(function(){
  var total = (window.__PROJECT__ && window.__PROJECT__.total_frames) || 12;
  var label = document.getElementById('label');
  var bar = document.getElementById('bar');
  window.renderFrame = function(n){
    var f = Math.max(0, Math.min(total - 1, Math.round(Number(n) || 0)));
    label.textContent = 'FRAME ' + f;
    bar.style.width = (10 + (f * 15)) + 'vmin';
    document.body.style.background = (f % 2 === 0) ? '#141414' : '#f4f2ed';
  };
  window.renderFrame(0);
  window.__ready = true;
})();
</script></body></html>
`;

function createFixture(name) {
  const dir = path.join(TMP, name);
  for (const sub of ['scene', 'assets', 'audio/mixes', 'renders/frames', 'renders/previews', 'renders/entrega', 'renders/qc']) {
    fs.mkdirSync(path.join(dir, sub), { recursive: true });
  }
  fs.writeFileSync(path.join(dir, 'scene', 'index.html'), SCENE_HTML);
  const config = {
    name,
    title: 'Gate Fixture',
    width: 272,
    height: 480,
    fps: 30,
    duration_sec: 0.4,
    total_frames: 12,
    accent: '#C8102E',
    scene: 'scene/index.html',
    timeline: null,
    approval_frames: [
      { name: 'inicio', frame: 0 },
      { name: 'medio', frame: 6 },
      { name: 'cierre', frame: 11 }
    ],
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

function approveContact(dir) {
  runOk('contact.js', ['--project', dir]);
  runOk('approve.js', ['--project', dir, '--stage', 'contact']);
}

function renderDraft(dir) {
  runOk('render.js', ['--project', dir, '--profile', 'draft', '--format', 'jpeg']);
  runOk('encode.js', ['--project', dir, '--profile', 'draft', '--ext', 'jpg']);
}

after(() => fs.rmSync(TMP, { recursive: true, force: true }));

// ---------------------------------------------------------------------------
// Bug 1 — audio efectivo en encode master
// ---------------------------------------------------------------------------
test('Bug 1: el draft aprobado con mixA permite master con mixA y bloquea master con mixB sin dejar artefacto', () => {
  const dir = createFixture('bug1-master-audio');
  const mixA = path.join(dir, 'audio', 'mixes', 'mixA.wav');
  const mixB = path.join(dir, 'audio', 'mixes', 'mixB.wav');
  makeWav(mixA, 440);
  makeWav(mixB, 880);
  const cfg = loadConfig(dir);
  cfg.audio.mix = 'audio/mixes/mixA.wav';
  saveConfig(dir, cfg);

  approveContact(dir);
  renderDraft(dir);
  runOk('approve.js', ['--project', dir, '--stage', 'draft']);
  runOk('render.js', ['--project', dir, '--profile', 'master']);

  // Master con la mezcla configurada (sin override): pasa y registra mixA.
  runOk('encode.js', ['--project', dir, '--profile', 'master']);
  const masterOut = path.join(dir, 'renders', 'entrega', 'bug1-master-audio.mp4');
  assert.ok(fs.existsSync(masterOut), 'el master con mixA debe existir');
  const encodesPath = path.join(dir, 'renders', 'entrega', '.encodes.json');
  let encodes = readJson(encodesPath);
  const masterDefault = encodes.entries.find(entry => entry.profile === 'master' && entry.out.endsWith('bug1-master-audio.mp4'));
  assert.ok(masterDefault, 'debe registrarse el master por defecto');
  assert.strictEqual(masterDefault.audio.rel, 'audio/mixes/mixA.wav');

  // Master con override explícito de la MISMA mezcla aprobada: también pasa.
  const overrideOut = 'renders/entrega/master-override-mixA.mp4';
  runOk('encode.js', ['--project', dir, '--profile', 'master', '--audio', 'audio/mixes/mixA.wav', '--out', overrideOut]);
  encodes = readJson(encodesPath);
  const masterOverride = encodes.entries.find(entry => entry.profile === 'master' && entry.out.endsWith('master-override-mixA.mp4'));
  assert.ok(masterOverride, 'debe registrarse el master con override de la misma mezcla');
  assert.strictEqual(masterOverride.audio.rel, 'audio/mixes/mixA.wav');
  const mastersBeforeBlocked = encodes.entries.filter(entry => entry.profile === 'master');

  // Master con una mezcla distinta a la aprobada: se bloquea.
  const blockedOut = 'renders/entrega/intento-mixB.mp4';
  const result = runScript('encode.js', [
    '--project', dir, '--profile', 'master',
    '--audio', 'audio/mixes/mixB.wav',
    '--out', blockedOut
  ]);
  assert.strictEqual(result.status, 1, result.output);
  assert.match(result.output, /GATE DRAFT|mezcla de audio/i);

  // El intento bloqueado no deja MP4, ni sidecar, ni entrada de master nueva.
  const blockedAbs = path.join(dir, blockedOut);
  assert.ok(!fs.existsSync(blockedAbs), 'el intento bloqueado no debe dejar MP4');
  assert.ok(!fs.existsSync(`${blockedAbs}.encode.json`), 'el intento bloqueado no debe dejar sidecar');
  encodes = readJson(encodesPath);
  assert.deepStrictEqual(encodes.entries.filter(entry => entry.profile === 'master'), mastersBeforeBlocked);
  assert.ok(!encodes.entries.some(entry => entry.out.endsWith('intento-mixB.mp4')));

  // El intento bloqueado no invalida la aprobación vigente del draft.
  runOk('approve.js', ['--project', dir, '--stage', 'draft', '--check']);
});

test('Bug 1: master con --audio se bloquea si el draft aprobado era mudo', () => {
  const dir = createFixture('bug1-silent-draft');
  approveContact(dir);
  renderDraft(dir);
  runOk('approve.js', ['--project', dir, '--stage', 'draft']);
  runOk('render.js', ['--project', dir, '--profile', 'master']);
  makeWav(path.join(dir, 'audio', 'mixes', 'mixA.wav'), 440);

  const blockedOut = 'renders/entrega/mudo-a-audio.mp4';
  const result = runScript('encode.js', [
    '--project', dir, '--profile', 'master',
    '--audio', 'audio/mixes/mixA.wav',
    '--out', blockedOut
  ]);
  assert.strictEqual(result.status, 1, result.output);
  assert.match(result.output, /GATE DRAFT|mezcla de audio/i);
  assert.ok(!fs.existsSync(path.join(dir, blockedOut)));
  assert.ok(!fs.existsSync(path.join(dir, `${blockedOut}.encode.json`)));
  const encodes = readJson(path.join(dir, 'renders', 'entrega', '.encodes.json'));
  assert.strictEqual(encodes.entries.filter(entry => entry.profile === 'master').length, 0);
});

// ---------------------------------------------------------------------------
// Bug 2 — contact --frames
// ---------------------------------------------------------------------------
test('Bug 2: contact estándar sin --frames sigue funcionando y aprobándose', () => {
  const dir = createFixture('bug2-standard');
  runOk('contact.js', ['--project', dir]);
  const manifestPath = path.join(dir, 'renders', 'previews', 'plans', '.contact_manifest.json');
  const manifest = readJson(manifestPath);
  assert.strictEqual(manifest.selection_source, 'config');
  assert.deepStrictEqual(manifest.plans.map(plan => [plan.name, plan.frame]), [
    ['inicio', 0],
    ['medio', 6],
    ['cierre', 11]
  ]);
  assert.strictEqual(manifest.frames_identity, approvalLib.framesIdentityHash(manifest.plans));
  assert.strictEqual(manifest.config_frames_identity, manifest.frames_identity);

  runOk('approve.js', ['--project', dir, '--stage', 'contact']);
  const check = runOk('approve.js', ['--project', dir, '--stage', 'contact', '--check']);
  assert.match(check.output, /OK contact/);
});

test('Bug 2: contact con --frames se aprueba sobre la selección efectiva mostrada', () => {
  const dir = createFixture('bug2-custom');
  runOk('contact.js', ['--project', dir, '--frames', '1,4,9']);
  const manifestPath = path.join(dir, 'renders', 'previews', 'plans', '.contact_manifest.json');
  const manifest = readJson(manifestPath);
  assert.strictEqual(manifest.selection_source, 'cli');
  assert.deepStrictEqual(manifest.plans.map(plan => [plan.name, plan.frame]), [
    ['01', 1],
    ['02', 4],
    ['03', 9]
  ]);
  assert.strictEqual(manifest.frames_identity, approvalLib.framesIdentityHash(manifest.plans));
  assert.ok(manifest.config_frames_identity, 'debe guardar la huella de la configuración de planos vigente');
  assert.notStrictEqual(manifest.config_frames_identity, manifest.frames_identity);

  runOk('approve.js', ['--project', dir, '--stage', 'contact']);
  const check = runOk('approve.js', ['--project', dir, '--stage', 'contact', '--check']);
  assert.match(check.output, /OK contact/);
});

test('Bug 2: modificar la selección después de generar el contact bloquea la aprobación', () => {
  const dir = createFixture('bug2-modified');
  runOk('contact.js', ['--project', dir, '--frames', '1,4,9']);
  const manifestPath = path.join(dir, 'renders', 'previews', 'plans', '.contact_manifest.json');
  const manifestBefore = fs.readFileSync(manifestPath, 'utf8');

  // A) Cambia la configuración de planos vigente (approval_frames).
  const cfg = loadConfig(dir);
  const originalFrames = JSON.parse(JSON.stringify(cfg.approval_frames));
  cfg.approval_frames = [
    { name: 'inicio', frame: 2 },
    { name: 'medio', frame: 6 },
    { name: 'cierre', frame: 10 }
  ];
  saveConfig(dir, cfg);
  let result = runScript('approve.js', ['--project', dir, '--stage', 'contact']);
  assert.strictEqual(result.status, 1, result.output);
  assert.match(result.output, /planos|selección/i);
  result = runScript('approve.js', ['--project', dir, '--stage', 'contact', '--check']);
  assert.strictEqual(result.status, 1, result.output);

  // Restaurar configuración y manifiesto originales.
  cfg.approval_frames = originalFrames;
  saveConfig(dir, cfg);
  fs.writeFileSync(manifestPath, manifestBefore);

  // B) Se altera la selección grabada en el manifiesto (frame de un plano).
  const tampered = JSON.parse(manifestBefore);
  tampered.plans[0].frame = 2;
  fs.writeFileSync(manifestPath, JSON.stringify(tampered, null, 2) + '\n');
  result = runScript('approve.js', ['--project', dir, '--stage', 'contact']);
  assert.strictEqual(result.status, 1, result.output);
  assert.match(result.output, /selección de planos|planos/i);
  result = runScript('approve.js', ['--project', dir, '--stage', 'contact', '--check']);
  assert.strictEqual(result.status, 1, result.output);
});

test('Bug 2: un cambio relevante de configuración visual sigue invalidando el contact', () => {
  const dir = createFixture('bug2-visual');
  runOk('contact.js', ['--project', dir, '--frames', '1,4,9']);
  runOk('approve.js', ['--project', dir, '--stage', 'contact']);
  runOk('approve.js', ['--project', dir, '--stage', 'contact', '--check']);

  fs.appendFileSync(path.join(dir, 'scene', 'index.html'), '\n<!-- cambio visual -->\n');

  let result = runScript('approve.js', ['--project', dir, '--stage', 'contact', '--check']);
  assert.strictEqual(result.status, 1, result.output);
  assert.match(result.output, /contenido visual|caduc/i);

  result = runScript('render.js', ['--project', dir, '--profile', 'draft', '--format', 'jpeg']);
  assert.strictEqual(result.status, 1, result.output);
  assert.match(result.output, /GATE CONTACT/);
});
