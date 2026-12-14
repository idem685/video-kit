/**
 * mux-audio.js + delivery en status.js.
 * Fixtures sintéticos en os.tmpdir(); base aprobado + copias por escenario.
 */
const { test, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const KIT = name => path.join(ROOT, 'kit', name);
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'videokit-mux-'));
const FFMPEG = fs.existsSync(path.join(ROOT, 'tools', process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'))
  ? path.join(ROOT, 'tools', process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg')
  : (process.env.FFMPEG || 'ffmpeg');

function runScript(name, args) {
  const result = spawnSync(process.execPath, [KIT(name), ...args], { encoding: 'utf8', cwd: ROOT });
  return {
    status: result.status,
    stdout: result.stdout || '',
    stderr: result.stderr || '',
    output: `${result.stdout || ''}${result.stderr || ''}`
  };
}

function runJson(name, projectDir, extra = []) {
  const result = runScript(name, ['--project', projectDir, '--json', ...extra]);
  let json = null;
  try { json = JSON.parse(result.stdout); } catch {}
  return { ...result, json };
}

function sha1File(file) {
  return crypto.createHash('sha1').update(fs.readFileSync(file)).digest('hex');
}

function makeAudio(file) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const result = spawnSync(FFMPEG, [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=1',
    '-ac', '2', '-c:a', 'pcm_s16le', file
  ], { encoding: 'utf8' });
  assert.strictEqual(result.status, 0, result.stderr || 'ffmpeg audio falló');
}

const BASE_SLUG = 'muxbase';

function createBaseProject() {
  const dir = path.join(TMP, 'base');
  for (const sub of [
    'scene', 'assets', 'candidates', 'audio/mixes',
    'renders/frames', 'renders/previews', 'renders/entrega', 'renders/qc'
  ]) fs.mkdirSync(path.join(dir, sub), { recursive: true });
  fs.writeFileSync(path.join(dir, 'project.json'), JSON.stringify({
    name: BASE_SLUG,
    title: 'Mux Base',
    width: 160,
    height: 96,
    fps: 10,
    duration_sec: 1,
    total_frames: 10,
    accent: '#E11D2E',
    scene: 'scene/index.html',
    timeline: 'timeline.json',
    elements: {},
    content: { lines: ['a', 'b', 'c'] },
    approval_frames: 'auto',
    paths: {
      frames: 'renders/frames',
      previews: 'renders/previews',
      delivery: 'renders/entrega',
      qc: 'renders/qc'
    },
    outputs: { video: `renders/entrega/${BASE_SLUG}.mp4` },
    audio: { mix: 'audio/mixes/mezcla.wav' },
    tools: {}
  }, null, 2) + '\n');
  fs.writeFileSync(path.join(dir, 'timeline.json'), JSON.stringify({
    version: 'v1', fps: 10, duration_sec: 1, total_frames: 10,
    acts: [{ id: 'a1', start: 0, end: 10 }],
    shots: [
      { id: 's1', act: 'a1', label: 'Uno', start: 0, end: 5 },
      { id: 's2', act: 'a1', label: 'Dos', start: 5, end: 10 }
    ],
    subtitles: [], cues: []
  }, null, 2) + '\n');
  fs.writeFileSync(path.join(dir, 'scene', 'index.html'), `<!DOCTYPE html>
<html lang="es"><head><meta charset="utf-8"><style>
html,body{margin:0;width:100vw;height:100vh;overflow:hidden;background:#111;color:#fff;font:12vmin/1 Arial,sans-serif}
#stage{display:flex;align-items:center;justify-content:center;width:100vw;height:100vh}
</style></head><body><div id="stage"></div><script>
(function(){
  var total=(window.__PROJECT__ && window.__PROJECT__.total_frames) || 10;
  var stage=document.getElementById('stage');
  window.renderFrame=function(n){var f=Math.max(0,Math.min(total-1,Number(n)||0));stage.textContent='F'+f;};
  window.renderFrame(0);
  window.__ready=true;
})();
</script></body></html>`);
  makeAudio(path.join(dir, 'audio', 'mixes', 'mezcla.wav'));

  const steps = [
    ['contact.js', ['--project', dir]],
    ['approve.js', ['--project', dir, '--stage', 'contact']],
    ['render.js', ['--project', dir, '--profile', 'draft', '--format', 'jpeg']],
    ['encode.js', ['--project', dir, '--profile', 'draft', '--ext', 'jpg']],
    ['approve.js', ['--project', dir, '--stage', 'draft']],
    ['render.js', ['--project', dir, '--profile', 'master']],
    ['encode.js', ['--project', dir, '--profile', 'master', '--ext', 'png']]
  ];
  for (const [script, args] of steps) {
    const result = runScript(script, args);
    assert.strictEqual(result.status, 0, `${script} falló:\n${result.output}`);
  }
  return dir;
}

function copyBase(name) {
  const target = path.join(TMP, name);
  fs.cpSync(BASE_DIR, target, { recursive: true });
  return target;
}

function masterPath(dir) {
  return path.join(dir, 'renders', 'entrega', `${BASE_SLUG}.mp4`);
}

function readRegistry(dir) {
  return JSON.parse(fs.readFileSync(path.join(dir, 'renders', 'entrega', '.encodes.json'), 'utf8'));
}

const BASE_DIR = createBaseProject();

after(() => fs.rmSync(TMP, { recursive: true, force: true }));

test('mux estándar: registra alterno operation=mux, sidecar y status lo clasifica mux_alternate', () => {
  const dir = copyBase('standard');
  const master = masterPath(dir);
  const masterShaBefore = sha1File(master);
  const masterBytesBefore = fs.readFileSync(master);
  const result = runScript('mux-audio.js', ['--project', dir]);
  assert.strictEqual(result.status, 0, result.output);
  assert.match(result.output, /no coincide con project\.outputs\.video/);
  assert.match(result.output, /qc\.js.*--video renders\/entrega\/muxbase_audio\.mp4 --loudness/);

  const outRel = `renders/entrega/${BASE_SLUG}_audio.mp4`;
  const outAbs = path.join(dir, 'renders', 'entrega', `${BASE_SLUG}_audio.mp4`);
  assert.ok(fs.existsSync(outAbs));
  assert.strictEqual(sha1File(master), masterShaBefore, 'el master original no debe cambiar');
  assert.deepStrictEqual(fs.readFileSync(master), masterBytesBefore);

  const registry = readRegistry(dir);
  const entry = registry.entries.find(item => item.out === outRel);
  assert.ok(entry, JSON.stringify(registry.entries.map(item => item.out)));
  assert.strictEqual(entry.profile, 'master');
  assert.strictEqual(entry.operation, 'mux');
  assert.strictEqual(entry.source_video, `renders/entrega/${BASE_SLUG}.mp4`);
  assert.strictEqual(entry.source_video_sha1, masterShaBefore);
  assert.strictEqual(entry.artifact.sha1, sha1File(outAbs));
  assert.strictEqual(entry.artifact.bytes, fs.statSync(outAbs).size);
  assert.ok(entry.audio && entry.audio.rel === 'audio/mixes/mezcla.wav');
  assert.strictEqual(entry.encode.video_codec, 'copy');
  const sidecar = path.join(dir, 'renders', 'entrega', `${BASE_SLUG}_audio.mp4.encode.json`);
  assert.ok(fs.existsSync(sidecar));
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(sidecar, 'utf8')), entry);

  const status = runJson('status.js', dir);
  assert.strictEqual(status.status, 0, status.output);
  assert.strictEqual(status.json.delivery.verified, false);
  const alternate = status.json.delivery.alternates.find(item => item.path === outRel);
  assert.ok(alternate, JSON.stringify(status.json.delivery.alternates));
  assert.strictEqual(alternate.classification, 'mux_alternate');
  const canonical = status.json.delivery.alternates.find(item => item.path === `renders/entrega/${BASE_SLUG}.mp4`);
  assert.strictEqual(canonical, undefined);
});

test('mux --replace exitoso: reemplaza master, limpia .bak, registra mux y delivery verificado tras QC', () => {
  const dir = copyBase('replace-ok');
  const master = masterPath(dir);
  const originalSha = sha1File(master);
  const result = runScript('mux-audio.js', ['--project', dir, '--replace']);
  assert.strictEqual(result.status, 0, result.output);
  assert.ok(fs.existsSync(master));

  const registry = readRegistry(dir);
  const entry = registry.entries.find(item => item.out === `renders/entrega/${BASE_SLUG}.mp4`);
  assert.ok(entry);
  assert.strictEqual(entry.profile, 'master');
  assert.strictEqual(entry.operation, 'mux');
  assert.strictEqual(entry.source_video_sha1, originalSha);
  assert.strictEqual(entry.artifact.sha1, sha1File(master));
  assert.strictEqual(entry.artifact.bytes, fs.statSync(master).size);

  const entregaFiles = fs.readdirSync(path.join(dir, 'renders', 'entrega'));
  assert.ok(!entregaFiles.some(name => name.includes('.bak-')), `no debe quedar .bak: ${entregaFiles.join(', ')}`);
  assert.ok(!entregaFiles.some(name => name.includes('.tmp-')), `no debe quedar .tmp: ${entregaFiles.join(', ')}`);
  assert.ok(entregaFiles.includes(`${BASE_SLUG}.mp4.encode.json`));

  const qc = runScript('qc.js', ['--project', dir, '--loudness']);
  assert.strictEqual(qc.status, 0, qc.output);
  const status = runJson('status.js', dir);
  assert.strictEqual(status.status, 0, status.output);
  assert.strictEqual(status.json.delivery.verified, true, JSON.stringify(status.json.delivery.issues));
  assert.strictEqual(status.json.delivery.encode.operation, 'mux');
  assert.strictEqual(status.json.qc.validation_status, 'validated');
  assert.strictEqual(status.json.master.status, 'approved');
  assert.strictEqual(status.json.next_allowed.operation, 'deliver');
  assert.strictEqual(status.json.next_allowed.requires_human, true);
  assert.strictEqual(status.json.delivery.alternates.filter(item => item.classification === 'draft').length, 1);
  assert.strictEqual(status.json.delivery.alternates.filter(item => item.classification === 'mux_alternate').length, 0);
});

test('mux --replace: fallo de FFmpeg conserva el original, limpia temporal y no registra', () => {
  const dir = copyBase('ffmpeg-fail');
  const master = masterPath(dir);
  const corrupt = Buffer.from('esto no es un mp4 valido');
  fs.writeFileSync(master, corrupt);
  const registryBefore = fs.readFileSync(path.join(dir, 'renders', 'entrega', '.encodes.json'), 'utf8');
  const result = runScript('mux-audio.js', ['--project', dir, '--replace']);
  assert.strictEqual(result.status, 1, result.output);
  assert.match(result.output, /FFmpeg falló|Mux abortado/);
  assert.deepStrictEqual(fs.readFileSync(master), corrupt, 'el archivo original debe permanecer intacto');
  const entregaFiles = fs.readdirSync(path.join(dir, 'renders', 'entrega'));
  assert.ok(!entregaFiles.some(name => name.includes('.tmp-') || name.includes('.bak-')));
  assert.strictEqual(fs.readFileSync(path.join(dir, 'renders', 'entrega', '.encodes.json'), 'utf8'), registryBefore);
});

test('mux --replace: fallo de registro restaura .bak, master original y .encodes.json', () => {
  const dir = copyBase('record-fail');
  const master = masterPath(dir);
  const originalBytes = fs.readFileSync(master);
  const originalSha = sha1File(master);
  const registryPath = path.join(dir, 'renders', 'entrega', '.encodes.json');
  const registryBefore = fs.readFileSync(registryPath, 'utf8');
  const sidecarPath = path.join(dir, 'renders', 'entrega', `${BASE_SLUG}.mp4.encode.json`);
  fs.rmSync(sidecarPath, { force: true });
  fs.mkdirSync(sidecarPath, { recursive: true }); // el registro del sidecar fallará

  const result = runScript('mux-audio.js', ['--project', dir, '--replace']);
  assert.strictEqual(result.status, 1, result.output);
  assert.match(result.output, /No se pudo registrar el mux/);
  assert.match(result.output, /master anterior restaurado|restaurado/);

  assert.deepStrictEqual(fs.readFileSync(master), originalBytes, 'debe restaurarse el master anterior');
  assert.strictEqual(sha1File(master), originalSha);
  assert.strictEqual(fs.readFileSync(registryPath, 'utf8'), registryBefore, 'debe restaurarse .encodes.json');
  const entregaFiles = fs.readdirSync(path.join(dir, 'renders', 'entrega'));
  assert.ok(!entregaFiles.some(name => name.includes('.tmp-') || name.includes('.bak-')));
  const registry = readRegistry(dir);
  const entry = registry.entries.find(item => item.out === `renders/entrega/${BASE_SLUG}.mp4`);
  assert.strictEqual(entry.operation, undefined);
  assert.strictEqual(entry.artifact.sha1, originalSha);
});

test('delivery: QC partial con audio no verifica entrega; chosen --loudness validated sí', () => {
  const dir = copyBase('delivery-qc');
  const fastQc = runScript('qc.js', ['--project', dir]);
  assert.strictEqual(fastQc.status, 0, fastQc.output);
  let status = runJson('status.js', dir);
  assert.strictEqual(status.status, 0, status.output);
  assert.strictEqual(status.json.qc.validation_status, 'partial');
  assert.strictEqual(status.json.delivery.verified, false);
  assert.strictEqual(status.json.next_allowed.operation, 'qc');
  assert.match(status.json.next_allowed.command, /qc\.js.*--loudness/);

  const loudQc = runScript('qc.js', ['--project', dir, '--loudness']);
  assert.strictEqual(loudQc.status, 0, loudQc.output);
  status = runJson('status.js', dir);
  assert.strictEqual(status.status, 0, status.output);
  assert.strictEqual(status.json.qc.validation_status, 'validated');
  assert.strictEqual(status.json.delivery.verified, true, JSON.stringify(status.json.delivery.issues));
});
