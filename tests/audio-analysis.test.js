/**
 * audio-analysis.js — análisis de audio de solo lectura.
 * Fixtures sintéticos con FFmpeg en os.tmpdir(); no toca projects/.
 */
const { test, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const analysis = require('../kit/audio-analysis.js');

const ROOT = path.resolve(__dirname, '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'videokit-audio-analysis-'));
const FFMPEG = fs.existsSync(path.join(ROOT, 'tools', process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'))
  ? path.join(ROOT, 'tools', process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg')
  : (process.env.FFMPEG || 'ffmpeg');

function makePatternWav(file, segments) {
  const args = ['-hide_banner', '-loglevel', 'error', '-y'];
  const filters = [];
  const labels = [];
  segments.forEach((segment, index) => {
    if (segment.type === 'tone') {
      args.push('-f', 'lavfi', '-i', `sine=frequency=440:sample_rate=48000:duration=${segment.duration}`);
    } else {
      args.push('-f', 'lavfi', '-i', `anullsrc=channel_layout=stereo:sample_rate=48000:d=${segment.duration}`);
    }
    filters.push(`[${index}:a]aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo[a${index}]`);
    labels.push(`[a${index}]`);
  });
  const filter = `${filters.join(';')};${labels.join('')}concat=n=${segments.length}:v=0:a=1[out]`;
  args.push('-filter_complex', filter, '-map', '[out]', '-c:a', 'pcm_s16le', file);
  const result = spawnSync(FFMPEG, args, { encoding: 'utf8' });
  assert.strictEqual(result.status, 0, result.stderr || 'ffmpeg falló');
}

const patternFile = path.join(TMP, 'patron.wav');
makePatternWav(patternFile, [
  { type: 'tone', duration: 0.4 },
  { type: 'silence', duration: 0.3 },
  { type: 'tone', duration: 0.4 },
  { type: 'silence', duration: 0.6 },
  { type: 'tone', duration: 0.3 }
]);

const pureToneFile = path.join(TMP, 'tono-largo.wav');
makePatternWav(pureToneFile, [{ type: 'tone', duration: 4 }]);

const project = { dir: TMP, fps: 30, frames: 60, config: {} };

after(() => fs.rmSync(TMP, { recursive: true, force: true }));

test('conversión seg-frames: nearest, presentación [start,end) y cobertura inclusiva', () => {
  const fps = 30;
  const frames = 90;
  const eps = 1e-6;

  // Instante de referencia: frame más cercano (bordes en 0.5 frame). 
  assert.strictEqual(analysis.secToNearestFrame(0, fps, frames), 0);
  assert.strictEqual(analysis.secToNearestFrame(1 / fps, fps, frames), 1);
  assert.strictEqual(analysis.secToNearestFrame(0.5 / fps - eps, fps, frames), 0);
  assert.strictEqual(analysis.secToNearestFrame(0.5 / fps + eps, fps, frames), 1);
  assert.strictEqual(analysis.secToNearestFrame(-1, fps, frames), 0);
  assert.strictEqual(analysis.secToNearestFrame(100, fps, frames), frames - 1);

  // Intervalo de presentación: frames cuyo instante n/fps cae en [start,end).
  assert.deepStrictEqual(analysis.secRangeToFrames(0, 1 / fps, fps, frames), { start_frame: 0, end_frame: 1 });
  assert.deepStrictEqual(analysis.secRangeToFrames(1 / fps, 2 / fps, fps, frames), { start_frame: 1, end_frame: 2 });
  assert.deepStrictEqual(analysis.secRangeToFrames(1 / fps - 1e-4, 1 / fps, fps, frames), { start_frame: 1, end_frame: 1 });
  assert.deepStrictEqual(analysis.secRangeToFrames(1 / fps + 1e-4, 2 / fps + 1e-4, fps, frames), { start_frame: 2, end_frame: 3 });
  assert.deepStrictEqual(analysis.secRangeToFrames(100, 101, fps, frames), { start_frame: 90, end_frame: 90 });
  // Propiedad: para todo frame n, n/fps dentro de [start,end) <=> start_frame <= n < end_frame.
  const startSec = 0.037;
  const endSec = 0.143;
  const range = analysis.secRangeToFrames(startSec, endSec, fps, 10);
  for (let n = 0; n < 10; n++) {
    const inRange = n / fps >= startSec && n / fps < endSec;
    const inFrames = n >= range.start_frame && n < range.end_frame;
    assert.strictEqual(inFrames, inRange, `frame ${n}`);
  }

  // Cobertura inclusiva: frames tocados por el intervalo [start,end).
  assert.deepStrictEqual(analysis.secRangeToCoveringFrames(0, 1 / fps, fps, frames), { start_frame: 0, end_frame: 1 });
  assert.deepStrictEqual(analysis.secRangeToCoveringFrames(1 / fps, 2 / fps, fps, frames), { start_frame: 1, end_frame: 2 });
  assert.deepStrictEqual(analysis.secRangeToCoveringFrames(0.01, 0.02, fps, frames), { start_frame: 0, end_frame: 1 });
  assert.deepStrictEqual(analysis.secRangeToFrames(0.01, 0.02, fps, frames), { start_frame: 1, end_frame: 1 });
  assert.deepStrictEqual(analysis.secRangeToCoveringFrames(1 / fps - 1e-4, 1 / fps + 1e-4, fps, frames), { start_frame: 0, end_frame: 2 });
  assert.deepStrictEqual(analysis.secRangeToFrames(1 / fps - 1e-4, 1 / fps + 1e-4, fps, frames), { start_frame: 1, end_frame: 2 });
  assert.deepStrictEqual(analysis.secRangeToCoveringFrames(100, 101, fps, frames), { start_frame: 90, end_frame: 90 });
});

test('probeAudio: metadatos reales del WAV sintético; archivo inexistente falla explícitamente', () => {
  const info = analysis.probeAudio(project, patternFile);
  assert.strictEqual(info.format, 'wav');
  assert.strictEqual(info.codec, 'pcm_s16le');
  assert.strictEqual(info.sample_rate, 48000);
  assert.strictEqual(info.channels, 2);
  assert.strictEqual(info.bit_depth, 16);
  assert.ok(Math.abs(info.duration_sec - 2) < 0.05, `duración ${info.duration_sec}`);
  assert.strictEqual(info.file, path.resolve(patternFile));
  assert.throws(() => analysis.probeAudio(project, path.join(TMP, 'no-existe.wav')), /No existe el archivo de audio/);
});

test('measureLoudness: mide LUFS/true peak con ebur128=peak=true', () => {
  const levels = analysis.measureLoudness(project, patternFile);
  assert.strictEqual(levels.measured, true);
  assert.ok(Number.isFinite(levels.lufs) && levels.lufs < 0, `lufs ${levels.lufs}`);
  assert.ok(Number.isFinite(levels.true_peak_dbfs), `peak ${levels.true_peak_dbfs}`);
});

test('detectSilences: detecta pausas y clasifica short (<0.5s) vs long (>=0.5s)', () => {
  const detected = analysis.detectSilences(project, patternFile, { durationSec: 2 });
  assert.strictEqual(detected.noise_db, -35);
  assert.strictEqual(detected.min_duration_sec, 0.25);
  assert.strictEqual(detected.silences.length, 2, JSON.stringify(detected.silences));
  const [first, second] = detected.silences;
  assert.ok(Math.abs(first.start_sec - 0.4) < 0.05);
  assert.ok(Math.abs(first.duration_sec - 0.3) < 0.05);
  assert.ok(Math.abs(second.start_sec - 1.1) < 0.05);
  assert.ok(Math.abs(second.duration_sec - 0.6) < 0.05);
  assert.strictEqual(first.duration_sec < 0.5 ? 'short' : 'long', 'short');
  assert.strictEqual(second.duration_sec < 0.5 ? 'short' : 'long', 'long');

  assert.throws(() => analysis.detectSilences(project, patternFile, { minDurationSec: 0 }), /minDurationSec/);
});

test('analyzeAudioFile: referencias aproximadas, frames de cobertura/presentación y warnings', () => {
  const result = analysis.analyzeAudioFile(project, patternFile, {
    silenceDb: -35,
    silenceMinSec: 0.25
  });
  assert.strictEqual(result.approximate, true);
  assert.strictEqual(result.editorial, false);
  assert.strictEqual(result.fps, 30);
  assert.strictEqual(result.total_frames, 60);
  assert.strictEqual(result.loudness.measured, true);
  assert.strictEqual(result.silence_analysis.noise_db, -35);
  assert.strictEqual(result.silence_analysis.classification_threshold_sec, 0.5);
  assert.strictEqual(result.silence_analysis.silences.length, 2);
  assert.strictEqual(result.silence_analysis.silences[0].classification, 'short');
  assert.strictEqual(result.silence_analysis.silences[1].classification, 'long');
  for (const silence of result.silence_analysis.silences) {
    assert.ok(Number.isInteger(silence.frames_covering.start_frame));
    assert.ok(Number.isInteger(silence.frames_covering.end_frame));
    assert.ok(Number.isInteger(silence.frames_presentation.start_frame));
    assert.ok(Number.isInteger(silence.frames_presentation.end_frame));
  }
  // 3 segmentos de voz aproximados (antes, entre y después de los silencios).
  const voice = result.voice_segments_approx;
  assert.strictEqual(voice.approximate, true);
  assert.strictEqual(voice.editorial, false);
  assert.strictEqual(voice.segments.length, 3);
  for (const segment of voice.segments) {
    assert.strictEqual(segment.approximate, true);
    assert.strictEqual(segment.editorial, false);
    assert.ok(Number.isInteger(segment.representative_frame));
    assert.ok(segment.representative_frame >= 0 && segment.representative_frame < result.total_frames);
  }
  assert.ok(!result.warnings.some(w => w.code === 'bit_depth_unavailable'));
});

test('analyzeAudioFile: sin silencios en audio largo emite warning y loudness se puede omitir', () => {
  const result = analysis.analyzeAudioFile(project, pureToneFile, {
    loudness: false,
    totalFrames: 120
  });
  assert.strictEqual(result.loudness.skipped, true);
  assert.strictEqual(result.loudness.measured, false);
  assert.ok(result.warnings.some(w => w.code === 'no_silences_detected'));
  assert.strictEqual(result.voice_segments_approx.segments.length, 1);
  assert.strictEqual(result.voice_segments_approx.segments[0].approximate, true);
});
