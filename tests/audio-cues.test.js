/**
 * audio-cues.js — análisis de pausas y cues de locución.
 *
 * Fixtures temporales aislados con un WAV sintético (tonos separados por una
 * pausa larga >= 0.35 s y una pausa corta ~0.15 s). No toca projects/.
 */
const { test, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'videokit-audio-cues-'));
const KIT = name => path.join(ROOT, 'kit', name);
const FFMPEG = fs.existsSync(path.join(ROOT, 'tools', 'ffmpeg.exe'))
  ? path.join(ROOT, 'tools', 'ffmpeg.exe')
  : (process.env.FFMPEG || 'ffmpeg');

function runCues(args, cwd = ROOT) {
  const result = spawnSync(process.execPath, [KIT('audio-cues.js'), ...args], { encoding: 'utf8', cwd });
  return { status: result.status, output: `${result.stdout || ''}${result.stderr || ''}` };
}

function near(actual, expected, tolerance = 0.02, label = '') {
  assert.ok(Number.isFinite(actual), `${label}: se esperaba un número, llegó ${actual}`);
  assert.ok(Math.abs(actual - expected) <= tolerance, `${label}: ${actual} != ${expected} (±${tolerance})`);
}

// 0.30 silencio · 0.50 tono A · 0.40 pausa larga · 0.50 tono B · 0.16 pausa corta · 0.50 tono C · 0.30 silencio
function makeSyntheticWav(file) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const result = spawnSync(FFMPEG, [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'aevalsrc=0:d=0.30:s=48000:c=mono',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=0.50:sample_rate=48000',
    '-f', 'lavfi', '-i', 'aevalsrc=0:d=0.40:s=48000:c=mono',
    '-f', 'lavfi', '-i', 'sine=frequency=660:duration=0.50:sample_rate=48000',
    '-f', 'lavfi', '-i', 'aevalsrc=0:d=0.16:s=48000:c=mono',
    '-f', 'lavfi', '-i', 'sine=frequency=880:duration=0.50:sample_rate=48000',
    '-f', 'lavfi', '-i', 'aevalsrc=0:d=0.30:s=48000:c=mono',
    '-filter_complex', '[0:a][1:a][2:a][3:a][4:a][5:a][6:a]concat=n=7:v=0:a=1[a]',
    '-map', '[a]', '-c:a', 'pcm_s16le', file
  ], { encoding: 'utf8' });
  assert.strictEqual(result.status, 0, result.stderr);
}

function createFixture(name, { withProjectJson = true, audioFile = 'locucion.wav' } = {}) {
  const dir = path.join(TMP, name);
  fs.mkdirSync(path.join(dir, 'audio', 'sources'), { recursive: true });
  if (withProjectJson) {
    fs.writeFileSync(path.join(dir, 'project.json'), JSON.stringify({
      name,
      fps: 30
    }, null, 2) + '\n');
  }
  if (audioFile) makeSyntheticWav(path.join(dir, 'audio', 'sources', audioFile));
  return dir;
}

after(() => fs.rmSync(TMP, { recursive: true, force: true }));

test('audio-cues: separa regiones, pausas mayores/menores y calcula frames con offset', () => {
  const dir = createFixture('cues-main');
  const result = runCues(['--project', dir, '--offset-sec', '1.0']);
  assert.strictEqual(result.status, 0, result.output);
  assert.match(result.output, /2\.66 s/);
  assert.match(result.output, /3 región\(es\)/);
  assert.match(result.output, /146 frames/);
  assert.match(result.output, /1 pausa\(s\) mayor\(es\)/);

  const cuesPath = path.join(dir, 'audio', 'locution_cues.json');
  const rawText = fs.readFileSync(cuesPath, 'utf8');
  assert.ok(rawText.startsWith('{\n  "source":'), 'el JSON debe estar formateado con 2 espacios');
  assert.ok(rawText.endsWith('\n'));
  const cues = JSON.parse(rawText);

  assert.strictEqual(cues.source, 'audio/sources/locucion.wav');
  assert.strictEqual(cues.fps, 30);
  assert.strictEqual(cues.offset_sec, 1);
  assert.strictEqual(cues.closing_sec, 1.5);
  assert.strictEqual(cues.noise, '-38dB');
  assert.strictEqual(cues.min_silence, 0.1);
  assert.strictEqual(cues.major_threshold, 0.25);
  assert.strictEqual(cues.sample_rate, 48000);
  assert.strictEqual(cues.channels, 1);

  near(cues.duration_sec, 2.66, 0.02, 'duration_sec');
  near(cues.leading_silence_sec, 0.30, 0.02, 'leading_silence_sec');
  near(cues.trailing_silence_sec, 0.30, 0.02, 'trailing_silence_sec');
  near(cues.speech_start_sec, 0.30, 0.02, 'speech_start_sec');
  near(cues.speech_end_sec, 2.36, 0.02, 'speech_end_sec');
  near(cues.effective_speech_sec, 2.06, 0.02, 'effective_speech_sec');

  assert.strictEqual(cues.voice_start_video_sec, 1);
  assert.strictEqual(cues.voice_start_frame, 30);
  near(cues.recommended_total_sec, 4.86, 0.02, 'recommended_total_sec');
  assert.strictEqual(cues.recommended_total_frames, 146);

  assert.strictEqual(cues.speech_regions.length, 3);
  assert.deepStrictEqual(cues.speech_regions.map(region => region.index), [1, 2, 3]);
  const first = cues.speech_regions[0];
  near(first.source_start_sec, 0.30, 0.02, 'region 1 source_start');
  near(first.source_end_sec, 0.80, 0.02, 'region 1 source_end');
  near(first.duration_sec, 0.50, 0.02, 'region 1 duration');
  near(first.video_start_sec, 1.30, 0.02, 'region 1 video_start');
  near(first.video_end_sec, 1.80, 0.02, 'region 1 video_end');
  assert.strictEqual(first.video_start_frame, 39);
  assert.strictEqual(first.video_end_frame, 54);

  // La pausa larga (0.40 s) es mayor; la corta (0.16 s) es menor.
  assert.strictEqual(cues.major_pauses.length, 1);
  const major = cues.major_pauses[0];
  near(major.source_start_sec, 0.80, 0.02, 'major start');
  near(major.source_end_sec, 1.20, 0.02, 'major end');
  near(major.source_mid_sec, 1.00, 0.02, 'major mid');
  near(major.duration_sec, 0.40, 0.02, 'major duration');
  near(major.video_cut_sec, 2.00, 0.02, 'major video_cut_sec');
  assert.strictEqual(major.video_cut_frame, 60);

  assert.strictEqual(cues.minor_pauses.length, 1);
  const minor = cues.minor_pauses[0];
  near(minor.source_start_sec, 1.70, 0.02, 'minor start');
  near(minor.source_end_sec, 1.86, 0.02, 'minor end');
  near(minor.source_mid_sec, 1.78, 0.02, 'minor mid');
  near(minor.duration_sec, 0.16, 0.02, 'minor duration');
  near(minor.video_cut_sec, 2.78, 0.02, 'minor video_cut_sec');
  assert.strictEqual(minor.video_cut_frame, 83);
});

test('audio-cues: falla con mensaje claro si no hay audio fuente', () => {
  const dir = createFixture('cues-missing', { audioFile: null });
  const result = runCues(['--project', dir]);
  assert.strictEqual(result.status, 1, result.output);
  assert.match(result.output, /No hay audio fuente en audio\/sources/);
  assert.match(result.output, /--input/);
  assert.ok(!fs.existsSync(path.join(dir, 'audio', 'locution_cues.json')));
});

test('audio-cues: falla por ambigüedad sin --input y respeta --input explícito', () => {
  const dir = path.join(TMP, 'cues-ambiguous');
  fs.mkdirSync(path.join(dir, 'audio', 'sources'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'project.json'), JSON.stringify({ name: 'cues-ambiguous', fps: 30 }, null, 2) + '\n');
  makeSyntheticWav(path.join(dir, 'audio', 'sources', 'a.wav'));
  fs.copyFileSync(path.join(dir, 'audio', 'sources', 'a.wav'), path.join(dir, 'audio', 'sources', 'b.wav'));

  let result = runCues(['--project', dir]);
  assert.strictEqual(result.status, 1, result.output);
  assert.match(result.output, /Hay 2 archivos de audio en audio\/sources/);
  assert.match(result.output, /--input/);
  assert.ok(!fs.existsSync(path.join(dir, 'audio', 'locution_cues.json')));

  result = runCues(['--project', dir, '--input', 'audio/sources/a.wav']);
  assert.strictEqual(result.status, 0, result.output);
  const cues = JSON.parse(fs.readFileSync(path.join(dir, 'audio', 'locution_cues.json'), 'utf8'));
  assert.strictEqual(cues.source, 'audio/sources/a.wav');
});

test('audio-cues: fps fallback 30 sin project.json y flags CLI aplicados', () => {
  const dir = createFixture('cues-flags', { withProjectJson: false });
  const result = runCues([
    '--project', dir,
    '--offset-sec', '0.5',
    '--closing-sec', '0.25',
    '--noise', '-40dB',
    '--min-silence', '0.12',
    '--major-threshold', '0.3'
  ]);
  assert.strictEqual(result.status, 0, result.output);
  const cues = JSON.parse(fs.readFileSync(path.join(dir, 'audio', 'locution_cues.json'), 'utf8'));
  assert.strictEqual(cues.fps, 30);
  assert.strictEqual(cues.offset_sec, 0.5);
  assert.strictEqual(cues.closing_sec, 0.25);
  assert.strictEqual(cues.noise, '-40dB');
  assert.strictEqual(cues.min_silence, 0.12);
  assert.strictEqual(cues.major_threshold, 0.3);
  assert.strictEqual(cues.voice_start_frame, 15);
  const expectedTotal = 0.5 + cues.speech_end_sec + 0.25;
  near(cues.recommended_total_sec, expectedTotal, 1e-5, 'recommended_total_sec');
  assert.strictEqual(cues.recommended_total_frames, Math.round(expectedTotal * 30));
  assert.strictEqual(cues.major_pauses.length, 1);
  assert.strictEqual(cues.minor_pauses.length, 1);
});
