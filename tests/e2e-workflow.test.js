/**
 * e2e-workflow.test.js — flujo integral en os.tmpdir().
 * No toca projects/ ni deja artefactos en el repo.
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
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'videokit-e2e-'));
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

function runOk(name, args) {
  const result = runScript(name, args);
  assert.strictEqual(result.status, 0, `${name} falló:\n${result.output}`);
  return result;
}

function runJson(name, args) {
  const result = runScript(name, [...args, '--json']);
  assert.strictEqual(result.status, 0, `${name} falló:\n${result.output}`);
  try {
    return JSON.parse(result.stdout);
  } catch (error) {
    assert.fail(`Salida no JSON de ${name}: ${error.message}\n${result.stdout}`);
  }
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

after(() => fs.rmSync(TMP, { recursive: true, force: true }));

test('flujo integral: scaffold → preflight → contact auto → invalidación → draft/master → QC reutilizado → mux replace con recuperación → status delivery', () => {
  const slug = 'e2e-flow';
  // 1) Scaffold en directorio temporal + preflight limpio (sin blocking).
  runOk('scaffold.js', [slug, '--duration', '1', '--width', '320', '--height', '180', '--title', 'E2E Flow', '--out', TMP]);
  const dir = path.join(TMP, slug);
  const cfgPath = path.join(dir, 'project.json');
  const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
  cfg.timeline = 'timeline.json';
  cfg.audio.mix = 'audio/mixes/mezcla.wav';
  fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2) + '\n');
  fs.writeFileSync(path.join(dir, 'timeline.json'), JSON.stringify({
    version: 'v1',
    fps: 30,
    duration_sec: 1,
    total_frames: 30,
    acts: [{ id: 'a1', label: 'Único', start: 0, end: 30 }],
    shots: [
      { id: 's1', act: 'a1', label: 'Uno', start: 0, end: 15 },
      { id: 's2', act: 'a1', label: 'Dos', start: 15, end: 30 }
    ],
    subtitles: [],
    cues: []
  }, null, 2) + '\n');
  makeAudio(path.join(dir, 'audio', 'mixes', 'mezcla.wav'));

  const preflight = runJson('preflight.js', ['--project', dir]);
  assert.strictEqual(preflight.schema_version, 1);
  assert.strictEqual(preflight.summary.blocking, 0, JSON.stringify(preflight.checks.filter(c => c.severity === 'blocking')));

  // 2) Contact automático + aprobación humana registrada.
  const contact1 = runOk('contact.js', ['--project', dir]);
  assert.match(contact1.stdout, /Selección automática \(auto-1\)/);
  let contactManifest = JSON.parse(fs.readFileSync(path.join(dir, 'renders', 'previews', 'plans', '.contact_manifest.json'), 'utf8'));
  assert.strictEqual(contactManifest.selection_source, 'auto');
  assert.deepStrictEqual(contactManifest.plans.map(plan => plan.frame), [7, 22]);
  runOk('approve.js', ['--project', dir, '--stage', 'contact']);
  runOk('approve.js', ['--project', dir, '--stage', 'contact', '--check']);

  // 3) Invalidación por cambio de timeline y nueva aprobación.
  const timelinePath = path.join(dir, 'timeline.json');
  const timeline = JSON.parse(fs.readFileSync(timelinePath, 'utf8'));
  timeline.shots[0].end = 10;
  timeline.shots[1].start = 10;
  fs.writeFileSync(timelinePath, JSON.stringify(timeline, null, 2) + '\n');
  const staleCheck = runScript('approve.js', ['--project', dir, '--stage', 'contact', '--check']);
  assert.strictEqual(staleCheck.status, 1, staleCheck.output);
  assert.match(staleCheck.output, /contenido visual|caducó|planos/i);
  runOk('contact.js', ['--project', dir]);
  contactManifest = JSON.parse(fs.readFileSync(path.join(dir, 'renders', 'previews', 'plans', '.contact_manifest.json'), 'utf8'));
  assert.deepStrictEqual(contactManifest.plans.map(plan => plan.frame), [5, 20]);
  runOk('approve.js', ['--project', dir, '--stage', 'contact']);
  runOk('approve.js', ['--project', dir, '--stage', 'contact', '--check']);

  // 4) Draft y master completos con audio, aprobación de draft y QC --loudness validado.
  runOk('render.js', ['--project', dir, '--profile', 'draft', '--format', 'jpeg']);
  runOk('encode.js', ['--project', dir, '--profile', 'draft', '--ext', 'jpg']);
  runOk('approve.js', ['--project', dir, '--stage', 'draft']);
  runOk('render.js', ['--project', dir, '--profile', 'master']);
  runOk('encode.js', ['--project', dir, '--profile', 'master', '--ext', 'png']);
  runOk('qc.js', ['--project', dir, '--loudness']);
  const qcPath = path.join(dir, 'renders', 'qc', `qc_${slug}.json`);
  let qcReport = JSON.parse(fs.readFileSync(qcPath, 'utf8'));
  assert.strictEqual(qcReport.validation_status, 'validated');
  assert.strictEqual(qcReport.encode_match.state, 'matched');
  assert.strictEqual(qcReport.measurements.loudness.status, 'measured');
  assert.strictEqual(qcReport.measurements.loudness.measured_in_this_run, true);
  const firstLufs = qcReport.measurements.loudness.lufs;

  // 5) Segunda corrida QC --loudness: reutiliza sin re-ejecutar ebur128.
  runOk('qc.js', ['--project', dir, '--loudness']);
  qcReport = JSON.parse(fs.readFileSync(qcPath, 'utf8'));
  assert.strictEqual(qcReport.validation_status, 'validated');
  assert.strictEqual(qcReport.measurements.loudness.status, 'reused');
  assert.strictEqual(qcReport.measurements.loudness.reused, true);
  assert.strictEqual(qcReport.measurements.loudness.measured_in_this_run, false);
  assert.strictEqual(qcReport.measurements.loudness.lufs, firstLufs);
  const runs = fs.readFileSync(path.join(dir, 'renders', 'runs.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line));
  const lastRun = runs[runs.length - 1];
  assert.strictEqual(lastRun.script, 'qc');
  assert.strictEqual(lastRun.qc_passes, 1); // solo ffprobe; ebur128 reutilizado

  // 6) mux --replace: actualización de registro, QC nuevo y recuperación ante fallo de registro.
  const master = path.join(dir, 'renders', 'entrega', `${slug}.mp4`);
  const muxOk = runOk('mux-audio.js', ['--project', dir, '--replace']);
  assert.match(muxOk.stdout, /reemplazado con respaldo\/verificación/);
  const registryPath = path.join(dir, 'renders', 'entrega', '.encodes.json');
  let registry = JSON.parse(fs.readFileSync(registryPath, 'utf8'));
  let masterEntry = registry.entries.find(entry => entry.out === `renders/entrega/${slug}.mp4`);
  assert.ok(masterEntry && masterEntry.profile === 'master' && masterEntry.operation === 'mux');
  assert.strictEqual(masterEntry.artifact.sha1, sha1File(master));
  assert.ok(!fs.readdirSync(path.join(dir, 'renders', 'entrega')).some(name => name.includes('.bak-') || name.includes('.tmp-')));

  // QC del master reemplazado (identidad nueva) y estado verificado antes del fallo.
  runOk('qc.js', ['--project', dir, '--loudness']);
  let status = runJson('status.js', ['--project', dir]);
  assert.strictEqual(status.delivery.verified, true, JSON.stringify(status.delivery.issues));

  // Fallo de registro: sidecar convertido en directorio; debe restaurar master y registro.
  const sidecar = path.join(dir, 'renders', 'entrega', `${slug}.mp4.encode.json`);
  fs.rmSync(sidecar, { force: true });
  fs.mkdirSync(sidecar, { recursive: true });
  const masterShaBeforeFail = sha1File(master);
  const masterBytesBeforeFail = fs.readFileSync(master);
  const registryBeforeFail = fs.readFileSync(registryPath, 'utf8');
  const muxFail = runScript('mux-audio.js', ['--project', dir, '--replace']);
  assert.strictEqual(muxFail.status, 1, muxFail.output);
  assert.match(muxFail.output, /No se pudo registrar el mux/);
  assert.match(muxFail.output, /restaurado/);
  assert.strictEqual(sha1File(master), masterShaBeforeFail);
  assert.deepStrictEqual(fs.readFileSync(master), masterBytesBeforeFail);
  assert.strictEqual(fs.readFileSync(registryPath, 'utf8'), registryBeforeFail);

  // 7) Status final: entrega verificada y próxima operación coherente.
  status = runJson('status.js', ['--project', dir]);
  assert.strictEqual(status.delivery.verified, true, JSON.stringify(status.delivery.issues));
  assert.strictEqual(status.delivery.encode.operation, 'mux');
  assert.strictEqual(status.qc.validation_status, 'validated');
  assert.strictEqual(status.blockers.length, 0);
  assert.strictEqual(status.next_allowed.operation, 'deliver');
  assert.strictEqual(status.next_allowed.requires_human, true);
});
