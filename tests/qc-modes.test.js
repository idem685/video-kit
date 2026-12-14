/**
 * QC en dos modos: rápido (ffprobe) por defecto vs estricto (--strict).
 *
 * No renderiza escenas: genera videos sintéticos cortos con ffmpeg y verifica
 * el comportamiento de kit/qc.js sobre un proyecto temporal.
 */
const { test, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const QC = path.join(ROOT, 'kit', 'qc.js');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'videokit-qc-'));

function pickFfmpeg() {
  const local = path.join(ROOT, 'tools', process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg');
  if (fs.existsSync(local)) return local;
  return process.env.FFMPEG || 'ffmpeg';
}
const FFMPEG = pickFfmpeg();

function makeVideo(file, { width = 1080, height = 1920, fps = 30, seconds = 1, audio = false }) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const args = [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', `testsrc=size=${width}x${height}:rate=${fps}`,
    '-t', String(seconds)
  ];
  if (audio) {
    args.push('-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-shortest', '-c:a', 'aac', '-b:a', '128k');
  }
  args.push('-c:v', 'libx264', '-pix_fmt', 'yuv420p', file);
  const result = spawnSync(FFMPEG, args, { encoding: 'utf8' });
  assert.strictEqual(result.status, 0, `ffmpeg falló: ${result.stderr}`);
}

function makeProject(name, options = {}) {
  const {
    width = 1080, height = 1920, fps = 30, seconds = 1,
    frames = Math.round(seconds * fps), mix = '',
    video = { width, height, fps, seconds, audio: false },
    qc = null
  } = options;
  const dir = path.join(TMP, name);
  for (const sub of ['renders/frames', 'renders/qc', 'renders/previews', 'renders/entrega', 'audio/mixes']) {
    fs.mkdirSync(path.join(dir, sub), { recursive: true });
  }
  const videoRel = `renders/entrega/${name}.mp4`;
  makeVideo(path.join(dir, videoRel), video);
  const config = {
    name,
    width,
    height,
    fps,
    duration_sec: seconds,
    total_frames: frames,
    scene: 'scene/index.html',
    paths: {
      frames: 'renders/frames',
      previews: 'renders/previews',
      delivery: 'renders/entrega',
      qc: 'renders/qc'
    },
    outputs: { video: videoRel },
    audio: { mix }
  };
  if (qc) config.qc = qc;
  fs.writeFileSync(path.join(dir, 'project.json'), JSON.stringify(config, null, 2));
  return { dir, report: path.join(dir, 'renders', 'qc', `qc_${name}.json`) };
}

function makeProfileVideo(file, options = {}) {
  const {
    width = 320, height = 180, fps = 30, seconds = 1,
    audio = true, audioRate = 48000, audioChannels = 2,
    audioCodec = 'aac', pixFmt = 'yuv420p', color = true,
    preset = 'ultrafast', metadata = null
  } = options;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const args = [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', `testsrc=size=${width}x${height}:rate=${fps}`
  ];
  if (audio) {
    args.push('-f', 'lavfi', '-i', `sine=frequency=440:sample_rate=48000:duration=${seconds}`);
  }
  args.push('-t', String(seconds));
  if (preset) args.push('-preset', preset);
  args.push('-c:v', 'libx264', '-pix_fmt', pixFmt);
  if (color) args.push('-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709');
  if (audio) {
    args.push('-c:a', audioCodec, '-ar', String(audioRate), '-ac', String(audioChannels), '-b:a', '128k', '-shortest');
  }
  if (metadata) {
    for (const [key, value] of Object.entries(metadata)) args.push('-metadata', `${key}=${value}`);
  }
  args.push(file);
  const result = spawnSync(FFMPEG, args, { encoding: 'utf8' });
  assert.strictEqual(result.status, 0, result.stderr || 'ffmpeg perfil falló');
}

function registerArtifact(projectDir, name, options = {}) {
  const videoRel = options.videoRel || `renders/entrega/${name}.mp4`;
  const full = path.join(projectDir, videoRel);
  const stat = fs.statSync(full);
  const sha1 = crypto.createHash('sha1').update(fs.readFileSync(full)).digest('hex');
  const registry = path.join(projectDir, 'renders', 'entrega', '.encodes.json');
  fs.mkdirSync(path.dirname(registry), { recursive: true });
  fs.writeFileSync(registry, JSON.stringify({
    version: 1,
    entries: [{
      profile: options.profile || 'master',
      out: videoRel,
      frames_dir: 'renders/frames',
      frames_render_key: 'test-render-key',
      frames_list_hash: 'test-list-hash',
      visual_hash: 'test-visual-hash',
      audio: null,
      encode: { vcodec: 'libx264', crf: '18', preset: 'ultrafast', pix_fmt: 'yuv420p', fps: 30 },
      artifact: {
        sha1,
        bytes: stat.size,
        width: options.width || 320,
        height: options.height || 180,
        duration_sec: options.duration_sec || 1
      },
      created_at: new Date().toISOString()
    }]
  }, null, 2) + '\n');
  return registry;
}

function lastRun(projectDir) {
  const runs = fs.readFileSync(path.join(projectDir, 'renders', 'runs.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line));
  return runs[runs.length - 1];
}

function runQc(projectDir, extra = []) {
  const result = spawnSync(process.execPath, [QC, '--project', projectDir, ...extra], { encoding: 'utf8' });
  return {
    status: result.status,
    output: `${result.stdout || ''}${result.stderr || ''}`
  };
}

function readReport(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

const ok = makeProject('ok');
const frames = makeProject('frames', { frames: 31 });
const badRes = makeProject('badres', { video: { width: 640, height: 360, fps: 30, seconds: 1, audio: false } });
const noAudio = makeProject('noaudio', { mix: 'audio/mixes/mix.wav' });
const badDuration = makeProject('baddur', { video: { width: 1080, height: 1920, fps: 30, seconds: 1.2, audio: false } });

after(() => fs.rmSync(TMP, { recursive: true, force: true }));

test('modo rápido: ffprobe, exit 0, sin contact sheet ni loudness', () => {
  const result = runQc(ok.dir);
  assert.strictEqual(result.status, 0, result.output);
  const report = readReport(ok.report);
  assert.strictEqual(report.mode, 'fast');
  assert.strictEqual(report.strict, false);
  assert.strictEqual(report.frames, 30);
  assert.strictEqual(report.loudness_measured, false);
  assert.strictEqual(report.loudness_lufs, null);
  assert.deepStrictEqual(report.strict_failures, []);
  assert.deepStrictEqual(report.fast_failures, []);
  assert.strictEqual(fs.existsSync(path.join(ok.dir, 'renders', 'previews', 'qc', 'contact_sheet.png')), false);
  const runs = fs.readFileSync(path.join(ok.dir, 'renders', 'runs.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line));
  const last = runs[runs.length - 1];
  assert.strictEqual(last.script, 'qc');
  assert.strictEqual(last.qc_passes, 1); // una sola pasada (ffprobe); sin loudness ni contact sheet
});

test('modo estricto: conteo de frames, loudness y contact sheet', () => {
  const result = runQc(ok.dir, ['--strict']);
  assert.strictEqual(result.status, 0, result.output);
  const report = readReport(ok.report);
  assert.strictEqual(report.mode, 'strict');
  assert.strictEqual(report.strict, true);
  assert.strictEqual(report.frames, 30);
  assert.strictEqual(report.loudness_measured, false); // sin pista de audio
  assert.strictEqual(fs.existsSync(path.join(ok.dir, 'renders', 'previews', 'qc', 'contact_sheet.png')), true);
});

test('frames: el rápido no cuenta frames, el estricto sí', () => {
  const fast = runQc(frames.dir);
  assert.strictEqual(fast.status, 0, fast.output);
  const strict = runQc(frames.dir, ['--strict']);
  assert.strictEqual(strict.status, 1, strict.output);
  assert.match(strict.output, /Frames: 30 \(esperado 31\)/);
});

test('rápido falla con resolución incorrecta', () => {
  const result = runQc(badRes.dir);
  assert.strictEqual(result.status, 1);
  assert.match(result.output, /Resolución: 640x360/);
});

test('rápido falla si falta la pista de audio esperada', () => {
  const result = runQc(noAudio.dir);
  assert.strictEqual(result.status, 1);
  assert.match(result.output, /Falta la pista de audio esperada/);
});

test('rápido falla con duración fuera de tolerancia', () => {
  const result = runQc(badDuration.dir);
  assert.strictEqual(result.status, 1);
  assert.match(result.output, /Duración:/);
});

test('QC ampliado: registrado, partial/validated, loudness medido/reutilizado y --decode', () => {
  const name = 'registered-audio';
  const dir = path.join(TMP, name);
  for (const sub of ['renders/frames', 'renders/qc', 'renders/previews', 'renders/entrega', 'audio/mixes']) {
    fs.mkdirSync(path.join(dir, sub), { recursive: true });
  }
  makeProfileVideo(path.join(dir, 'renders', 'entrega', `${name}.mp4`), { audio: true });
  fs.writeFileSync(path.join(dir, 'project.json'), JSON.stringify({
    name,
    width: 320,
    height: 180,
    fps: 30,
    duration_sec: 1,
    total_frames: 30,
    scene: 'scene/index.html',
    paths: { frames: 'renders/frames', previews: 'renders/previews', delivery: 'renders/entrega', qc: 'renders/qc' },
    outputs: { video: `renders/entrega/${name}.mp4` },
    audio: { mix: 'audio/mixes/mezcla.wav' }
  }, null, 2));
  registerArtifact(dir, name);
  const reportPath = path.join(dir, 'renders', 'qc', `qc_${name}.json`);

  // Rápido sin --loudness: controles obligatorios OK, falta loudness => partial.
  let result = runQc(dir);
  assert.strictEqual(result.status, 0, result.output);
  let report = readReport(reportPath);
  assert.strictEqual(report.validation_status, 'partial');
  assert.strictEqual(report.encode_match.state, 'matched');
  assert.strictEqual(report.identity_verified, true);
  assert.strictEqual(report.measurements.loudness.status, 'omitted');
  assert.strictEqual(report.loudness_measured, false);
  assert.strictEqual(report.lufs_target, null);
  assert.strictEqual(report.true_peak_max_dbfs, null);
  assert.ok(report.checks.some(check => check.id === 'video.codec' && check.status === 'pass'));
  assert.ok(report.checks.some(check => check.id === 'audio.loudness_target' && check.status === 'not_applicable'));
  assert.strictEqual(lastRun(dir).qc_passes, 1);

  // --loudness: mide ebur128 sin conteo de frames ni contact sheet.
  result = runQc(dir, ['--loudness']);
  assert.strictEqual(result.status, 0, result.output);
  report = readReport(reportPath);
  assert.strictEqual(report.validation_status, 'validated');
  assert.strictEqual(report.measurements.loudness.status, 'measured');
  assert.strictEqual(report.measurements.loudness.measured_in_this_run, true);
  assert.strictEqual(report.measurements.loudness.reused, false);
  assert.ok(Number.isFinite(report.measurements.loudness.lufs));
  assert.ok(Number.isFinite(report.measurements.loudness.true_peak_dbfs));
  assert.strictEqual(report.loudness_measured, true);
  assert.strictEqual(report.frames, 30); // metadato, sin -count_frames
  assert.strictEqual(fs.existsSync(path.join(dir, 'renders', 'previews', 'qc', 'contact_sheet.png')), false);
  assert.strictEqual(lastRun(dir).qc_passes, 2); // ffprobe + ebur128
  const firstLufs = report.measurements.loudness.lufs;

  // Segunda corrida --loudness: reutiliza la medición previa válida.
  result = runQc(dir, ['--loudness']);
  assert.strictEqual(result.status, 0, result.output);
  report = readReport(reportPath);
  assert.strictEqual(report.measurements.loudness.status, 'reused');
  assert.strictEqual(report.measurements.loudness.reused, true);
  assert.strictEqual(report.measurements.loudness.measured_in_this_run, false);
  assert.strictEqual(report.measurements.loudness.lufs, firstLufs);
  assert.strictEqual(lastRun(dir).qc_passes, 1); // solo ffprobe, sin ebur128

  // --remeasure implica --loudness e ignora la medición previa.
  result = runQc(dir, ['--remeasure']);
  assert.strictEqual(result.status, 0, result.output);
  report = readReport(reportPath);
  assert.strictEqual(report.measurements.loudness.status, 'measured');
  assert.strictEqual(report.measurements.loudness.measured_in_this_run, true);
  assert.strictEqual(report.measurements.loudness.reused, false);
  assert.strictEqual(lastRun(dir).qc_passes, 2);

  // --decode ejecuta decodificación completa.
  result = runQc(dir, ['--loudness', '--decode', '--remeasure']);
  assert.strictEqual(result.status, 0, result.output);
  report = readReport(reportPath);
  assert.strictEqual(report.decode_checked, true);
  assert.strictEqual(report.decode_ok, true);
  assert.ok(report.checks.some(check => check.id === 'integrity.decode' && check.status === 'pass'));
  assert.strictEqual(lastRun(dir).qc_passes, 3); // ffprobe + ebur128 + decode

  // --loudness sobre video sin audio: no aplicable, sin fallar.
  const silent = runQc(ok.dir, ['--loudness']);
  assert.strictEqual(silent.status, 0, silent.output);
  const silentReport = readReport(ok.report);
  assert.strictEqual(silentReport.measurements.loudness.status, 'not_applicable');
  assert.strictEqual(silentReport.loudness_measured, false);
});

test('loudness: umbrales solo se aplican si están configurados', () => {
  const name = 'loudness-thresholds';
  const dir = path.join(TMP, name);
  for (const sub of ['renders/qc', 'renders/entrega']) fs.mkdirSync(path.join(dir, sub), { recursive: true });
  makeProfileVideo(path.join(dir, 'renders', 'entrega', `${name}.mp4`), { audio: true });
  fs.writeFileSync(path.join(dir, 'project.json'), JSON.stringify({
    name,
    width: 320,
    height: 180,
    fps: 30,
    duration_sec: 1,
    total_frames: 30,
    scene: 'scene/index.html',
    paths: { frames: 'renders/frames', previews: 'renders/previews', delivery: 'renders/entrega', qc: 'renders/qc' },
    outputs: { video: `renders/entrega/${name}.mp4` },
    audio: { mix: 'audio/mixes/mezcla.wav' },
    qc: { lufs_target: 0, lufs_tolerance: 0.1, true_peak_max: -100 }
  }, null, 2));
  registerArtifact(dir, name);
  const result = runQc(dir, ['--loudness']);
  assert.strictEqual(result.status, 1, result.output);
  const report = readReport(path.join(dir, 'renders', 'qc', `qc_${name}.json`));
  assert.strictEqual(report.validation_status, 'failed');
  assert.ok(report.checks.some(check => check.id === 'audio.loudness_target' && check.status === 'fail' && check.severity === 'blocking'));
  assert.ok(report.checks.some(check => check.id === 'audio.true_peak_target' && check.status === 'fail' && check.severity === 'blocking'));
  assert.ok(report.blocking_failures.some(message => /Loudness:/.test(message)));
  assert.ok(report.blocking_failures.some(message => /True peak:/.test(message)));
});

test('reutilización de loudness: se invalida por path, sha/bytes, versión/parámetros o --remeasure', () => {
  const name = 'loudness-reuse';
  const dir = path.join(TMP, name);
  for (const sub of ['renders/qc', 'renders/entrega', 'other']) fs.mkdirSync(path.join(dir, sub), { recursive: true });
  const videoRel = `renders/entrega/${name}.mp4`;
  makeProfileVideo(path.join(dir, videoRel), { audio: true });
  fs.writeFileSync(path.join(dir, 'project.json'), JSON.stringify({
    name,
    width: 320,
    height: 180,
    fps: 30,
    duration_sec: 1,
    total_frames: 30,
    scene: 'scene/index.html',
    paths: { frames: 'renders/frames', previews: 'renders/previews', delivery: 'renders/entrega', qc: 'renders/qc' },
    outputs: { video: videoRel },
    audio: { mix: 'audio/mixes/mezcla.wav' }
  }, null, 2));
  registerArtifact(dir, name);
  const reportPath = path.join(dir, 'renders', 'qc', `qc_${name}.json`);

  assert.strictEqual(runQc(dir, ['--loudness']).status, 0);
  let report = readReport(reportPath);
  assert.strictEqual(report.measurements.loudness.status, 'measured');

  // Mismo archivo copiado a otra ruta (mismo basename): no debe reutilizar por path distinto.
  fs.copyFileSync(path.join(dir, videoRel), path.join(dir, 'other', `${name}.mp4`));
  let result = runQc(dir, ['--video', `other/${name}.mp4`, '--loudness']);
  assert.strictEqual(result.status, 0, result.output);
  report = readReport(reportPath);
  assert.strictEqual(report.measurements.loudness.status, 'measured');
  assert.strictEqual(report.measurements.loudness.measured_in_this_run, true);
  assert.strictEqual(report.encode_match.state, 'unregistered');
  assert.strictEqual(report.validation_status, 'not_validated');

  // Restaurar medición para el video canónico y probar cambio de versión/parámetros.
  assert.strictEqual(runQc(dir, ['--loudness']).status, 0);
  report = readReport(reportPath);
  assert.strictEqual(report.measurements.loudness.status, 'measured'); // path canónico; prev era otro path
  fs.writeFileSync(reportPath, JSON.stringify({
    ...report,
    measurements: { loudness: { ...report.measurements.loudness, params: { filter: 'ebur128=peak=true&otro=1' } } }
  }, null, 2));
  result = runQc(dir, ['--loudness']);
  assert.strictEqual(result.status, 0, result.output);
  report = readReport(reportPath);
  assert.strictEqual(report.measurements.loudness.status, 'measured');
  assert.strictEqual(report.measurements.loudness.reused, false);

  // Cambiar el archivo (mismo path, SHA1/bytes distintos): no reutiliza y queda identity_mismatch.
  makeProfileVideo(path.join(dir, videoRel), { audio: true, metadata: { comment: 'cambio-identidad' } });
  result = runQc(dir, ['--loudness']);
  assert.strictEqual(result.status, 0, result.output);
  report = readReport(reportPath);
  assert.strictEqual(report.measurements.loudness.status, 'measured');
  assert.strictEqual(report.measurements.loudness.reused, false);
  assert.strictEqual(report.encode_match.state, 'identity_mismatch');
  assert.strictEqual(report.encode_match.entry_found, true);
  assert.strictEqual(report.encode_match.sha1_match, false);
  assert.strictEqual(report.validation_status, 'not_validated');
});

test('encode_match distingue unregistered de identity_mismatch; ausencia no es mismatch', () => {
  // ok.dir no tiene .encodes.json
  const unregistered = runQc(ok.dir);
  assert.strictEqual(unregistered.status, 0, unregistered.output);
  let report = readReport(ok.report);
  assert.strictEqual(report.encode_match.state, 'unregistered');
  assert.strictEqual(report.encode_match.entry_found, false);
  assert.strictEqual(report.validation_status, 'not_validated');

  const dir = path.join(TMP, 'identity-mismatch');
  for (const sub of ['renders/qc', 'renders/entrega']) fs.mkdirSync(path.join(dir, sub), { recursive: true });
  makeProfileVideo(path.join(dir, 'renders', 'entrega', 'identity-mismatch.mp4'), { audio: false });
  fs.writeFileSync(path.join(dir, 'project.json'), JSON.stringify({
    name: 'identity-mismatch',
    width: 320,
    height: 180,
    fps: 30,
    duration_sec: 1,
    total_frames: 30,
    scene: 'scene/index.html',
    paths: { frames: 'renders/frames', previews: 'renders/previews', delivery: 'renders/entrega', qc: 'renders/qc' },
    outputs: { video: 'renders/entrega/identity-mismatch.mp4' },
    audio: { mix: '' }
  }, null, 2));
  registerArtifact(dir, 'identity-mismatch');
  // Regenerar con otros bytes conservando ruta.
  makeProfileVideo(path.join(dir, 'renders', 'entrega', 'identity-mismatch.mp4'), { audio: false, metadata: { comment: 'otro' } });
  const mismatch = runQc(dir);
  assert.strictEqual(mismatch.status, 0, mismatch.output);
  report = readReport(path.join(dir, 'renders', 'qc', 'qc_identity-mismatch.json'));
  assert.strictEqual(report.encode_match.state, 'identity_mismatch');
  assert.strictEqual(report.encode_match.entry_found, true);
  assert.strictEqual(report.validation_status, 'not_validated');
  assert.ok(!report.fast_failures.some(message => /Resolución|FPS|Duración/.test(message)));
});

test('checks de perfil: warnings en legacy/custom y bloqueantes en registrado o enforce', () => {
  // Video con pix_fmt incorrecto y sin metadata de color.
  const legacy = makeProject('legacy-profile', {
    width: 320, height: 180,
    video: { width: 320, height: 180, fps: 30, seconds: 1, audio: false },
    mix: ''
  });
  // Reemplazar por un video con pix_fmt yuv444p sin color.
  makeProfileVideo(path.join(legacy.dir, 'renders', 'entrega', 'legacy-profile.mp4'), {
    audio: false, pixFmt: 'yuv444p', color: false
  });
  let result = runQc(legacy.dir);
  assert.strictEqual(result.status, 0, result.output);
  let report = readReport(legacy.report);
  assert.strictEqual(report.validation_status, 'not_validated');
  const pixCheck = report.checks.find(check => check.id === 'video.pix_fmt');
  assert.ok(pixCheck && pixCheck.status === 'warning' && pixCheck.severity === 'warning');

  // Mismo archivo registrado en .encodes.json => perfil bloqueante.
  registerArtifact(legacy.dir, 'legacy-profile');
  result = runQc(legacy.dir);
  assert.strictEqual(result.status, 1, result.output);
  report = readReport(legacy.report);
  assert.strictEqual(report.validation_status, 'failed');
  const enforcedPix = report.checks.find(check => check.id === 'video.pix_fmt');
  assert.ok(enforcedPix && enforcedPix.status === 'fail' && enforcedPix.severity === 'blocking');
  assert.ok(report.blocking_failures.some(message => /Pixel format/.test(message)));

  // Proyecto no registrado pero con qc.expected.enforce=true.
  const enforced = makeProject('enforced-profile', {
    width: 320, height: 180,
    video: { width: 320, height: 180, fps: 30, seconds: 1, audio: false },
    mix: '',
    qc: { expected: { enforce: true } }
  });
  makeProfileVideo(path.join(enforced.dir, 'renders', 'entrega', 'enforced-profile.mp4'), {
    audio: false, pixFmt: 'yuv444p', color: false
  });
  result = runQc(enforced.dir);
  assert.strictEqual(result.status, 1, result.output);
  report = readReport(enforced.report);
  assert.strictEqual(report.validation_status, 'failed');
  assert.strictEqual(report.encode_match.state, 'unregistered');
  assert.ok(report.checks.some(check => check.id === 'video.pix_fmt' && check.severity === 'blocking' && check.status === 'fail'));
});

test('perfil de audio incorrecto en archivo registrado es bloqueante', () => {
  const name = 'bad-audio-profile';
  const dir = path.join(TMP, name);
  for (const sub of ['renders/qc', 'renders/entrega']) fs.mkdirSync(path.join(dir, sub), { recursive: true });
  makeProfileVideo(path.join(dir, 'renders', 'entrega', `${name}.mp4`), {
    audio: true, audioRate: 44100, audioChannels: 1
  });
  fs.writeFileSync(path.join(dir, 'project.json'), JSON.stringify({
    name,
    width: 320,
    height: 180,
    fps: 30,
    duration_sec: 1,
    total_frames: 30,
    scene: 'scene/index.html',
    paths: { frames: 'renders/frames', previews: 'renders/previews', delivery: 'renders/entrega', qc: 'renders/qc' },
    outputs: { video: `renders/entrega/${name}.mp4` },
    audio: { mix: 'audio/mixes/mezcla.wav' }
  }, null, 2));
  registerArtifact(dir, name);
  const result = runQc(dir, ['--loudness']);
  assert.strictEqual(result.status, 1, result.output);
  const report = readReport(path.join(dir, 'renders', 'qc', `qc_${name}.json`));
  assert.strictEqual(report.validation_status, 'failed');
  assert.ok(report.checks.some(check => check.id === 'audio.sample_rate' && check.status === 'fail' && check.severity === 'blocking'));
  assert.ok(report.checks.some(check => check.id === 'audio.channels' && check.status === 'fail' && check.severity === 'blocking'));
});
