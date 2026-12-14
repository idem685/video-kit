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
    video = { width, height, fps, seconds, audio: false }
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
  fs.writeFileSync(path.join(dir, 'project.json'), JSON.stringify(config, null, 2));
  return { dir, report: path.join(dir, 'renders', 'qc', `qc_${name}.json`) };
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
