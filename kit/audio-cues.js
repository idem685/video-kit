#!/usr/bin/env node
/**
 * audio-cues.js — analiza la pista de locución con ffprobe + ffmpeg silencedetect
 * y genera projects/<slug>/audio/locution_cues.json con tiempos y frames
 * recomendados para armar timeline.json.
 *
 * Uso:
 *   node kit/audio-cues.js --project <slug|projects/<slug>>
 *   node kit/audio-cues.js --project projects/mi-video --input audio/sources/locucion.wav
 *   node kit/audio-cues.js --project projects/mi-video --offset-sec 1.0 --closing-sec 1.5 \
 *     --noise -38dB --min-silence 0.10 --major-threshold 0.25
 *
 * No modifica el audio ni timeline.json: solo escribe audio/locution_cues.json.
 * Los cortes sugeridos son referencias para revisión editorial, no decisiones automáticas.
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { KIT_ROOT, arg, findFfmpeg, findFfprobe } = require('./project');

const AUDIO_EXT_RE = /\.(mp3|wav|m4a|aac|ogg|flac)$/i;
const DEFAULT_FPS = 30;
const DEFAULTS = {
  offset_sec: 1.0,
  closing_sec: 1.5,
  noise: '-38dB',
  min_silence: 0.10,
  major_threshold: 0.25
};
const EDGE_TOLERANCE_SEC = 0.01;
const EPS = 1e-6;

function fail(message) {
  console.error(message);
  process.exit(1);
}

function roundSec(value) {
  return Math.round(value * 1e6) / 1e6;
}

function numericArg(name, fallback, { min = null, exclusiveMin = null } = {}) {
  const raw = arg(name, null);
  if (raw === null) return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value)) fail(`Valor inválido para --${name}: "${raw}".`);
  if (min !== null && value < min) fail(`--${name} debe ser >= ${min}.`);
  if (exclusiveMin !== null && value <= exclusiveMin) fail(`--${name} debe ser > ${exclusiveMin}.`);
  return value;
}

function noiseArg() {
  const raw = arg('noise', null);
  if (raw === null) return DEFAULTS.noise;
  const text = String(raw).trim();
  const match = text.match(/^(-?\d+(?:\.\d+)?)(?:db)?$/i);
  if (!match) fail(`Valor inválido para --noise: "${text}" (ej. -38dB).`);
  return `${match[1]}dB`;
}

function resolveProjectDir(value) {
  if (value === null || value === undefined || !String(value).trim()) {
    fail('Falta --project. Uso: node kit/audio-cues.js --project projects/<slug> [--input <ruta>]');
  }
  const text = String(value).trim();
  const candidates = path.isAbsolute(text)
    ? [path.resolve(text)]
    : [path.resolve(process.cwd(), text), path.join(KIT_ROOT, 'projects', text)];
  const found = [...new Set(candidates)].find(candidate => {
    try { return fs.statSync(candidate).isDirectory(); } catch { return false; }
  });
  if (!found) fail(`No encontré el proyecto "${text}".`);
  return found;
}

function readProjectMeta(projectDir) {
  const file = path.join(projectDir, 'project.json');
  if (!fs.existsSync(file)) return { config: {}, fps: DEFAULT_FPS };
  let config;
  try {
    config = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  } catch (error) {
    fail(`project.json inválido en ${projectDir}: ${error.message}`);
  }
  const fpsValue = Number(config && config.fps);
  const fps = Number.isFinite(fpsValue) && fpsValue > 0 ? fpsValue : DEFAULT_FPS;
  return { config: config && typeof config === 'object' ? config : {}, fps };
}

function listSourceAudio(projectDir) {
  const sourcesDir = path.join(projectDir, 'audio', 'sources');
  let entries = [];
  try {
    entries = fs.readdirSync(sourcesDir, { withFileTypes: true });
  } catch {
    entries = [];
  }
  return entries
    .filter(entry => entry.isFile() && AUDIO_EXT_RE.test(entry.name))
    .map(entry => entry.name)
    .sort();
}

function resolveInputAudio(projectDir, inputValue) {
  if (inputValue !== null && inputValue !== undefined && String(inputValue).trim()) {
    const text = String(inputValue).trim();
    const candidates = path.isAbsolute(text)
      ? [path.resolve(text)]
      : [path.resolve(projectDir, text), path.resolve(process.cwd(), text)];
    const found = [...new Set(candidates)].find(candidate => {
      try { return fs.statSync(candidate).isFile(); } catch { return false; }
    });
    if (!found) fail(`No existe el audio de entrada: ${text}.`);
    return found;
  }
  const files = listSourceAudio(projectDir);
  if (!files.length) {
    fail('No hay audio fuente en audio/sources/ con extensión .mp3, .wav, .m4a, .aac, .ogg o .flac. Pasá --input <ruta>.');
  }
  if (files.length > 1) {
    fail(`Hay ${files.length} archivos de audio en audio/sources/ (${files.join(', ')}). Pasá --input <ruta> para elegir uno.`);
  }
  return path.join(projectDir, 'audio', 'sources', files[0]);
}

function displaySource(projectDir, abs) {
  const rel = path.relative(projectDir, abs);
  if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) return rel.split(path.sep).join('/');
  return abs;
}

function probeAudio(toolProject, file) {
  const result = spawnSync(findFfprobe(toolProject), [
    '-v', 'error',
    '-show_entries', 'format=duration',
    '-show_entries', 'stream=codec_type,codec_name,sample_rate,channels,duration',
    '-of', 'json',
    file
  ], { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
  if (result.error) fail(`No se pudo ejecutar ffprobe: ${result.error.message}`);
  if (result.status !== 0) {
    const detail = String(result.stderr || '').trim() || `exit ${result.status}`;
    fail(`ffprobe falló para ${path.basename(file)}: ${detail}`);
  }
  let info;
  try {
    info = JSON.parse(result.stdout);
  } catch {
    fail(`ffprobe devolvió JSON inválido para ${path.basename(file)}.`);
  }
  const streams = Array.isArray(info.streams) ? info.streams : [];
  const stream = streams.find(item => item.codec_type === 'audio' && Number(item.sample_rate) > 0)
    || streams.find(item => Number(item.sample_rate) > 0);
  if (!stream) fail(`No se encontró pista de audio en ${path.basename(file)}.`);
  const formatDuration = Number(info.format && info.format.duration);
  const streamDuration = Number(stream.duration);
  const duration = Number.isFinite(formatDuration) && formatDuration > 0
    ? formatDuration
    : (Number.isFinite(streamDuration) && streamDuration > 0 ? streamDuration : null);
  if (!duration) fail(`No se pudo determinar la duración de ${path.basename(file)}.`);
  return {
    duration_sec: duration,
    sample_rate: Number(stream.sample_rate),
    channels: Number(stream.channels)
  };
}

function parseSilences(text, durationSec) {
  const silences = [];
  let currentStart = null;
  for (const line of String(text).split(/\r?\n/)) {
    const startMatch = line.match(/silence_start:\s*(-?[\d.]+)/);
    if (startMatch) {
      currentStart = Math.max(0, Math.min(durationSec, Number(startMatch[1])));
      continue;
    }
    const endMatch = line.match(/silence_end:\s*(-?[\d.]+)(?:\s*\|\s*silence_duration:\s*(-?[\d.]+))?/);
    if (endMatch) {
      const end = Math.max(0, Math.min(durationSec, Number(endMatch[1])));
      let start = currentStart;
      if (start === null) {
        const reported = endMatch[2] !== undefined ? Number(endMatch[2]) : 0;
        start = Math.max(0, end - (Number.isFinite(reported) && reported >= 0 ? reported : 0));
      }
      start = Math.min(start, end);
      const duration = end - start;
      if (duration > 0) silences.push({ start_sec: start, end_sec: end, duration_sec: duration });
      currentStart = null;
    }
  }
  if (currentStart !== null) {
    const start = Math.max(0, Math.min(durationSec, currentStart));
    if (durationSec > start) silences.push({ start_sec: start, end_sec: durationSec, duration_sec: durationSec - start });
  }
  silences.sort((a, b) => a.start_sec - b.start_sec || a.end_sec - b.end_sec);
  return silences;
}

function detectSilences(toolProject, file, noise, minSilence, durationSec) {
  const result = spawnSync(findFfmpeg(toolProject), [
    '-hide_banner', '-nostats', '-i', file,
    '-af', `silencedetect=noise=${noise}:d=${minSilence}`,
    '-f', 'null', process.platform === 'win32' ? 'NUL' : '/dev/null'
  ], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (result.error) fail(`No se pudo ejecutar ffmpeg: ${result.error.message}`);
  if (result.status !== 0) {
    const detail = String(result.stderr || '').trim().split(/\r?\n/).slice(-1)[0] || `exit ${result.status}`;
    fail(`ffmpeg silencedetect falló para ${path.basename(file)}: ${detail}`);
  }
  const text = `${result.stdout || ''}\n${result.stderr || ''}`;
  return parseSilences(text, durationSec);
}

function main() {
  const offsetSec = numericArg('offset-sec', DEFAULTS.offset_sec, { min: 0 });
  const closingSec = numericArg('closing-sec', DEFAULTS.closing_sec, { min: 0 });
  const noise = noiseArg();
  const minSilence = numericArg('min-silence', DEFAULTS.min_silence, { exclusiveMin: 0 });
  const majorThreshold = numericArg('major-threshold', DEFAULTS.major_threshold, { exclusiveMin: 0 });

  const projectDir = resolveProjectDir(arg('project', null));
  const { config, fps } = readProjectMeta(projectDir);
  const toolProject = { dir: projectDir, config };
  const inputAbs = resolveInputAudio(projectDir, arg('input', null));
  const probe = probeAudio(toolProject, inputAbs);
  const durationSec = probe.duration_sec;
  const silences = detectSilences(toolProject, inputAbs, noise, minSilence, durationSec);

  let leadingIndex = -1;
  let trailingIndex = -1;
  if (silences.length) {
    if (silences[0].start_sec <= EDGE_TOLERANCE_SEC) leadingIndex = 0;
    const last = silences[silences.length - 1];
    if (durationSec - last.end_sec <= EDGE_TOLERANCE_SEC) trailingIndex = silences.length - 1;
  }

  const leadingSilenceSec = leadingIndex === 0 ? silences[0].end_sec : 0;
  const trailingSilenceSec = trailingIndex >= 0 ? Math.max(0, durationSec - silences[trailingIndex].start_sec) : 0;
  const speechStartSec = leadingIndex === 0 ? silences[0].end_sec : 0;
  const speechEndSec = trailingIndex >= 0 ? silences[trailingIndex].start_sec : durationSec;
  const effectiveSpeechSec = Math.max(0, speechEndSec - speechStartSec);

  const rawRegions = [];
  let cursor = 0;
  for (const silence of silences) {
    if (silence.start_sec > cursor + EPS) rawRegions.push({ start: cursor, end: silence.start_sec });
    cursor = Math.max(cursor, silence.end_sec);
  }
  if (durationSec > cursor + EPS) rawRegions.push({ start: cursor, end: durationSec });

  const speechRegions = rawRegions.map((region, index) => {
    const videoStartRaw = region.start + offsetSec;
    const videoEndRaw = region.end + offsetSec;
    return {
      index: index + 1,
      source_start_sec: roundSec(region.start),
      source_end_sec: roundSec(region.end),
      duration_sec: roundSec(region.end - region.start),
      video_start_sec: roundSec(videoStartRaw),
      video_end_sec: roundSec(videoEndRaw),
      video_start_frame: Math.round(videoStartRaw * fps),
      video_end_frame: Math.round(videoEndRaw * fps)
    };
  });

  const mapPause = silence => {
    const mid = (silence.start_sec + silence.end_sec) / 2;
    const cutRaw = mid + offsetSec;
    return {
      source_start_sec: roundSec(silence.start_sec),
      source_end_sec: roundSec(silence.end_sec),
      source_mid_sec: roundSec(mid),
      duration_sec: roundSec(silence.end_sec - silence.start_sec),
      video_cut_sec: roundSec(cutRaw),
      video_cut_frame: Math.round(cutRaw * fps)
    };
  };

  const internalSilences = silences.filter((_, index) => index !== leadingIndex && index !== trailingIndex);
  const majorPauses = internalSilences
    .filter(silence => silence.duration_sec >= majorThreshold - EPS)
    .map(mapPause);
  const minorPauses = internalSilences
    .filter(silence => silence.duration_sec >= minSilence - EPS && silence.duration_sec < majorThreshold - EPS)
    .map(mapPause);

  const voiceStartVideoSec = offsetSec;
  const voiceStartFrame = Math.round(offsetSec * fps);
  const recommendedTotalRaw = offsetSec + speechEndSec + closingSec;
  const recommendedTotalSec = roundSec(recommendedTotalRaw);
  const recommendedTotalFrames = Math.round(recommendedTotalRaw * fps);

  const output = {
    source: displaySource(projectDir, inputAbs),
    fps,
    offset_sec: offsetSec,
    closing_sec: closingSec,
    noise,
    min_silence: minSilence,
    major_threshold: majorThreshold,
    duration_sec: roundSec(durationSec),
    sample_rate: probe.sample_rate,
    channels: probe.channels,
    leading_silence_sec: roundSec(leadingSilenceSec),
    trailing_silence_sec: roundSec(trailingSilenceSec),
    speech_start_sec: roundSec(speechStartSec),
    speech_end_sec: roundSec(speechEndSec),
    effective_speech_sec: roundSec(effectiveSpeechSec),
    voice_start_video_sec: voiceStartVideoSec,
    voice_start_frame: voiceStartFrame,
    recommended_total_sec: recommendedTotalSec,
    recommended_total_frames: recommendedTotalFrames,
    speech_regions: speechRegions,
    major_pauses: majorPauses,
    minor_pauses: minorPauses
  };

  const outputPath = path.join(projectDir, 'audio', 'locution_cues.json');
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, JSON.stringify(output, null, 2) + '\n', 'utf8');

  const projectName = config.name || path.basename(projectDir);
  console.log(`Locución — ${projectName}`);
  console.log(`  fuente: ${output.source} · ${roundSec(durationSec)} s · ${output.sample_rate} Hz · ${output.channels} ch`);
  console.log(`  voz: ${roundSec(speechStartSec)}–${roundSec(speechEndSec)} s (${roundSec(effectiveSpeechSec)} s) · ${speechRegions.length} región(es)`);
  console.log(`  video: offset ${offsetSec} s · total recomendado ${recommendedTotalSec} s (${recommendedTotalFrames} frames) · ${majorPauses.length} pausa(s) mayor(es) · ${minorPauses.length} pausa(s) menor(es)`);
  console.log(`  salida: ${path.relative(process.cwd(), outputPath) || outputPath}`);
}

try {
  main();
} catch (error) {
  console.error(error.message || String(error));
  process.exit(1);
}
