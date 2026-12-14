/**
 * audio-analysis.js — análisis de audio de solo lectura (ffprobe/ffmpeg).
 *
 * No escribe archivos ni modifica el audio. Todas las funciones aceptan un
 * `project` estilo loadProject() o null / un objeto mínimo con `fps`, `frames`
 * y opcionalmente `dir`/`config`. Los procesos externos se invocan con
 * findFfmpeg/findFfprobe de kit/project.js.
 *
 * Conversión segundos -> frames (renderer: el frame n se evalúa en t = n/fps):
 *   - secToNearestFrame: instante de referencia -> frame más cercano.
 *   - secRangeToFrames: intervalo de presentación [start,end) -> frames cuyo
 *     instante n/fps cae dentro del intervalo (ceil en ambos extremos).
 *   - secRangeToCoveringFrames: cobertura inclusiva de cualquier frame tocado
 *     por el rango (floor(start*fps) a ceil(end*fps), extremo final exclusivo).
 *
 * Los silencios y `voice_segments_approx` son referencias técnicas aproximadas:
 * nunca son cortes editoriales automáticos ni reemplazan la decisión humana.
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { findFfmpeg, findFfprobe } = require('./project');

const CLASSIFICATION_THRESHOLD_SEC = 0.5;
const DEFAULT_NOISE_DB = -35;
const DEFAULT_MIN_DURATION_SEC = 0.25;
const SNAP_EPSILON = 1e-9;

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function validateTimebase(fps, totalFrames) {
  if (typeof fps !== 'number' || !Number.isFinite(fps) || fps <= 0) {
    throw new RangeError('fps debe ser un número positivo.');
  }
  if (!Number.isInteger(totalFrames) || totalFrames <= 0) {
    throw new RangeError('totalFrames debe ser un entero positivo.');
  }
}

function requireFiniteSeconds(value, name) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new TypeError(`${name} debe ser un número finito.`);
  }
}

// Evita que errores de coma flotante (p.ej. (1/30)*30 = 0.9999999999999999)
// muevan un floor/ceil en un límite exacto de frame.
function scaleSeconds(sec, fps) {
  const scaled = sec * fps;
  const nearest = Math.round(scaled);
  return Math.abs(scaled - nearest) <= SNAP_EPSILON ? nearest : scaled;
}

/** Instante de referencia: frame más cercano al instante `sec`. */
function secToNearestFrame(sec, fps, totalFrames) {
  validateTimebase(fps, totalFrames);
  requireFiniteSeconds(sec, 'sec');
  const scaled = scaleSeconds(sec, fps);
  return clamp(Math.round(scaled), 0, totalFrames - 1);
}

/**
 * Intervalo de presentación [start_frame, end_frame): incluye los frames n
 * cuyo instante n/fps pertenece a [start_sec, end_sec). El extremo final es
 * exclusivo. Un intervalo más corto que un frame puede quedar vacío.
 */
function secRangeToFrames(startSec, endSec, fps, totalFrames) {
  validateTimebase(fps, totalFrames);
  requireFiniteSeconds(startSec, 'startSec');
  requireFiniteSeconds(endSec, 'endSec');
  if (endSec < startSec) throw new RangeError('endSec debe ser >= startSec.');
  const startFrame = clamp(Math.ceil(scaleSeconds(startSec, fps)), 0, totalFrames);
  const endFrame = clamp(Math.ceil(scaleSeconds(endSec, fps)), 0, totalFrames);
  return { start_frame: startFrame, end_frame: endFrame };
}

/**
 * Cobertura inclusiva: frames tocados por [start_sec, end_sec), desde
 * floor(start*fps) hasta ceil(end*fps) (extremo final exclusivo).
 */
function secRangeToCoveringFrames(startSec, endSec, fps, totalFrames) {
  validateTimebase(fps, totalFrames);
  requireFiniteSeconds(startSec, 'startSec');
  requireFiniteSeconds(endSec, 'endSec');
  if (endSec < startSec) throw new RangeError('endSec debe ser >= startSec.');
  const startFrame = clamp(Math.floor(scaleSeconds(startSec, fps)), 0, totalFrames);
  const endFrame = clamp(Math.ceil(scaleSeconds(endSec, fps)), 0, totalFrames);
  return { start_frame: startFrame, end_frame: endFrame };
}

function toolProject(project) {
  if (!project) return null;
  return {
    ...project,
    dir: project.dir || process.cwd(),
    config: project.config || {}
  };
}

function resolveAudioFile(project, file) {
  if (typeof file !== 'string' || !file.trim()) throw new Error('Ruta de audio vacía.');
  const base = project && project.dir ? project.dir : process.cwd();
  const abs = path.isAbsolute(file) ? path.normalize(file) : path.resolve(base, file);
  let stat;
  try {
    stat = fs.statSync(abs);
  } catch {
    throw new Error(`No existe el archivo de audio: ${abs}`);
  }
  if (!stat.isFile()) throw new Error(`La ruta de audio no es un archivo: ${abs}`);
  return abs;
}

function spawnChecked(command, args, label, maxBuffer = 64 * 1024 * 1024) {
  const result = spawnSync(command, args, { encoding: 'utf8', maxBuffer });
  if (result.error) {
    throw new Error(`No se pudo ejecutar ${label} (${command}): ${result.error.message}`);
  }
  return result;
}

function probeAudio(project, file) {
  const safeProject = toolProject(project);
  const abs = resolveAudioFile(safeProject, file);
  const ffprobe = findFfprobe(safeProject);
  const args = [
    '-v', 'error',
    '-show_entries', 'format=duration,format_name,bit_rate',
    '-show_entries', 'stream=codec_type,codec_name,codec_long_name,sample_rate,channels,channel_layout,bits_per_sample,bits_per_raw_sample,start_time,duration,bit_rate',
    '-of', 'json',
    abs
  ];
  const result = spawnChecked(ffprobe, args, 'ffprobe', 16 * 1024 * 1024);
  if (result.status !== 0) {
    const detail = String(result.stderr || '').trim() || `exit ${result.status}`;
    throw new Error(`ffprobe falló para ${path.basename(abs)}: ${detail}`);
  }
  let info;
  try {
    info = JSON.parse(result.stdout);
  } catch {
    throw new Error(`ffprobe devolvió JSON inválido para ${path.basename(abs)}.`);
  }
  const streams = Array.isArray(info.streams) ? info.streams : [];
  const stream = streams.find(s => s.codec_type === 'audio' && Number(s.sample_rate) > 0)
    || streams.find(s => Number(s.sample_rate) > 0);
  if (!stream) throw new Error(`No se encontró stream de audio en ${path.basename(abs)}.`);
  const format = info.format || {};
  const formatDuration = Number(format.duration);
  const streamDuration = Number(stream.duration);
  const durationSec = Number.isFinite(formatDuration) && formatDuration > 0
    ? formatDuration
    : (Number.isFinite(streamDuration) && streamDuration > 0 ? streamDuration : null);
  const sampleBits = Number(stream.bits_per_sample);
  const rawBits = Number(stream.bits_per_raw_sample);
  const bitDepth = Number.isFinite(sampleBits) && sampleBits > 0
    ? sampleBits
    : (Number.isFinite(rawBits) && rawBits > 0 ? rawBits : null);
  const formatBitRate = Number(format.bit_rate);
  const streamBitRate = Number(stream.bit_rate);
  return {
    file: abs,
    format: format.format_name || stream.codec_name || '',
    codec: stream.codec_name || '',
    codec_long_name: stream.codec_long_name || '',
    sample_rate: Number(stream.sample_rate) || null,
    channels: Number(stream.channels) || null,
    channel_layout: stream.channel_layout || null,
    bit_depth: bitDepth,
    duration_sec: durationSec,
    stream_duration_sec: Number.isFinite(streamDuration) && streamDuration > 0 ? streamDuration : null,
    bit_rate: Number.isFinite(formatBitRate) && formatBitRate > 0
      ? formatBitRate
      : (Number.isFinite(streamBitRate) && streamBitRate > 0 ? streamBitRate : null)
  };
}

function parseLoudnessText(text) {
  const integrated = [...text.matchAll(/I:\s*(-?[\d.,]+|-inf)\s*LUFS/gi)].pop();
  const peak = [...text.matchAll(/Peak:\s*(-?[\d.,]+|-inf)\s*dBFS/gi)].pop();
  const parse = value => (value && !/inf/i.test(value)) ? Number(value.replace(',', '.')) : null;
  const lufs = integrated ? parse(integrated[1]) : null;
  const truePeak = peak ? parse(peak[1]) : null;
  return {
    lufs: lufs !== null && Number.isFinite(lufs) ? lufs : null,
    true_peak_dbfs: truePeak !== null && Number.isFinite(truePeak) ? truePeak : null
  };
}

function measureLoudness(project, file) {
  const safeProject = toolProject(project);
  const abs = resolveAudioFile(safeProject, file);
  const ffmpeg = findFfmpeg(safeProject);
  const result = spawnChecked(ffmpeg, [
    '-hide_banner', '-i', abs,
    '-af', 'ebur128=peak=true',
    '-f', 'null', process.platform === 'win32' ? 'NUL' : '/dev/null'
  ], 'ffmpeg ebur128');
  if (result.status !== 0) {
    const detail = String(result.stderr || '').trim().split(/\r?\n/).slice(-1)[0] || `exit ${result.status}`;
    throw new Error(`No se pudo medir loudness de ${path.basename(abs)}: ${detail}`);
  }
  const parsed = parseLoudnessText(`${result.stdout || ''}\n${result.stderr || ''}`);
  return {
    measured: parsed.lufs !== null && parsed.true_peak_dbfs !== null,
    lufs: parsed.lufs,
    true_peak_dbfs: parsed.true_peak_dbfs
  };
}

function parseSilences(text, durationSec, minDurationSec) {
  const silences = [];
  let currentStart = null;
  for (const line of String(text).split(/\r?\n/)) {
    const startMatch = line.match(/silence_start:\s*(-?[\d.]+)/);
    if (startMatch) {
      currentStart = Math.max(0, Number(startMatch[1]));
      continue;
    }
    const endMatch = line.match(/silence_end:\s*(-?[\d.]+)\s*\|\s*silence_duration:\s*(-?[\d.]+)/);
    if (endMatch) {
      const end = Number(endMatch[1]);
      const reportedDuration = Number(endMatch[2]);
      let start = currentStart;
      if (start === null) start = Math.max(0, end - (Number.isFinite(reportedDuration) ? reportedDuration : 0));
      const safeStart = clamp(start, 0, Number.isFinite(durationSec) && durationSec > 0 ? durationSec : start);
      const safeEnd = clamp(end, safeStart, Number.isFinite(durationSec) && durationSec > 0 ? durationSec : end);
      const dur = Number.isFinite(reportedDuration) && reportedDuration >= 0
        ? reportedDuration
        : (safeEnd - safeStart);
      if (dur >= minDurationSec) {
        silences.push({ start_sec: safeStart, end_sec: safeEnd, duration_sec: dur, open_ended: false });
      }
      currentStart = null;
    }
  }
  if (currentStart !== null) {
    if (Number.isFinite(durationSec) && durationSec > currentStart) {
      const dur = durationSec - currentStart;
      if (dur >= minDurationSec) {
        silences.push({ start_sec: currentStart, end_sec: durationSec, duration_sec: dur, open_ended: true });
      }
    } else {
      silences.push({ start_sec: currentStart, end_sec: null, duration_sec: null, open_ended: true });
    }
  }
  return silences;
}

function detectSilences(project, file, opts = {}) {
  const safeProject = toolProject(project);
  const abs = resolveAudioFile(safeProject, file);
  const noiseDb = opts.noiseDb !== undefined ? Number(opts.noiseDb) : DEFAULT_NOISE_DB;
  const minDurationSec = opts.minDurationSec !== undefined ? Number(opts.minDurationSec) : DEFAULT_MIN_DURATION_SEC;
  if (!Number.isFinite(noiseDb)) throw new RangeError('noiseDb debe ser un número finito.');
  if (!Number.isFinite(minDurationSec) || minDurationSec <= 0) {
    throw new RangeError('minDurationSec debe ser un número positivo.');
  }
  const durationSec = (typeof opts.durationSec === 'number' && Number.isFinite(opts.durationSec) && opts.durationSec > 0)
    ? opts.durationSec
    : null;
  const ffmpeg = findFfmpeg(safeProject);
  const filter = `silencedetect=noise=${noiseDb}dB:d=${minDurationSec}`;
  const result = spawnChecked(ffmpeg, [
    '-hide_banner', '-i', abs,
    '-af', filter,
    '-f', 'null', process.platform === 'win32' ? 'NUL' : '/dev/null'
  ], 'ffmpeg silencedetect');
  if (result.status !== 0) {
    const detail = String(result.stderr || '').trim().split(/\r?\n/).slice(-1)[0] || `exit ${result.status}`;
    throw new Error(`No se pudo analizar silencios de ${path.basename(abs)}: ${detail}`);
  }
  const text = `${result.stdout || ''}\n${result.stderr || ''}`;
  const silences = parseSilences(text, durationSec, minDurationSec);
  return {
    file: abs,
    noise_db: noiseDb,
    min_duration_sec: minDurationSec,
    silences
  };
}

function resolveAnalysisFps(project, opts) {
  const raw = opts.fps !== undefined ? opts.fps
    : (project && project.fps !== undefined ? project.fps : (project && project.config && project.config.fps));
  const fps = Number(raw);
  if (!Number.isFinite(fps) || fps <= 0) throw new Error('fps inválido para análisis de frames.');
  return fps;
}

function resolveAnalysisFrames(project, opts, fps, durationSec) {
  const raw = opts.totalFrames !== undefined ? opts.totalFrames
    : (project && project.frames !== undefined ? project.frames
      : (project && project.total_frames !== undefined ? project.total_frames
        : (project && project.config && project.config.total_frames)));
  let frames = Number(raw);
  if (!Number.isInteger(frames) || frames <= 0) {
    if (Number.isFinite(durationSec) && durationSec > 0) frames = Math.max(1, Math.round(durationSec * fps));
    else throw new Error('No se pudo determinar total_frames para el análisis de audio.');
  }
  return frames;
}

function toFrameRange(seconds, fps, totalFrames) {
  const covering = secRangeToCoveringFrames(seconds.start_sec, seconds.end_sec, fps, totalFrames);
  const presentation = secRangeToFrames(seconds.start_sec, seconds.end_sec, fps, totalFrames);
  const collapsed = seconds.end_sec > seconds.start_sec
    && presentation.start_frame === presentation.end_frame;
  return {
    start_sec: seconds.start_sec,
    end_sec: seconds.end_sec,
    duration_sec: seconds.duration_sec,
    frames_covering: covering,
    frames_presentation: presentation,
    presentation_collapsed: collapsed
  };
}

/**
 * Análisis completo de un archivo de audio: metadatos, loudness/true peak
 * (opcional) y silencios/segmentos de voz aproximados con referencias a frames.
 * Solo lee el archivo y ejecuta ffprobe/ffmpeg con salida a null.
 */
function analyzeAudioFile(project, file, opts = {}) {
  const probe = probeAudio(project, file);
  if (!(typeof probe.duration_sec === 'number' && probe.duration_sec > 0)) {
    throw new Error(`No se pudo determinar la duración de ${path.basename(probe.file)}.`);
  }
  const durationSec = probe.duration_sec;
  const fps = resolveAnalysisFps(project, opts);
  const totalFrames = resolveAnalysisFrames(project, opts, fps, durationSec);
  const warnings = [];
  const addWarning = (code, message, details) => {
    const entry = { code, message };
    if (details !== undefined) entry.details = details;
    warnings.push(entry);
  };

  if (probe.bit_depth === null) {
    addWarning('bit_depth_unavailable', 'ffprobe no informó profundidad de bits; no se asume un valor.');
  }

  let loudness;
  if (opts.loudness === false) {
    loudness = { measured: false, skipped: true, lufs: null, true_peak_dbfs: null };
  } else {
    try {
      const measured = measureLoudness(project, file);
      loudness = { ...measured, skipped: false };
      if (!measured.measured) {
        addWarning('loudness_unmeasurable', 'No se pudieron leer LUFS/true peak del archivo.');
      }
    } catch (error) {
      loudness = { measured: false, skipped: false, lufs: null, true_peak_dbfs: null };
      addWarning('loudness_failed', `No se pudo medir loudness: ${error.message}`);
    }
  }

  const noiseDb = opts.noiseDb !== undefined ? opts.noiseDb : (opts.silenceDb !== undefined ? opts.silenceDb : DEFAULT_NOISE_DB);
  const minDurationSec = opts.minDurationSec !== undefined
    ? opts.minDurationSec
    : (opts.silenceMinSec !== undefined ? opts.silenceMinSec : DEFAULT_MIN_DURATION_SEC);
  const classificationThresholdSec = opts.classificationThresholdSec !== undefined
    ? Number(opts.classificationThresholdSec)
    : CLASSIFICATION_THRESHOLD_SEC;

  let rawSilences = [];
  if (opts.silences !== false) {
    const detected = detectSilences(project, file, {
      noiseDb,
      minDurationSec,
      durationSec
    });
    rawSilences = detected.silences;
  }

  const silences = rawSilences.map(item => {
    const startSec = clamp(item.start_sec, 0, durationSec);
    const endSec = item.end_sec === null || item.end_sec === undefined
      ? durationSec
      : clamp(item.end_sec, startSec, durationSec);
    const duration = Math.max(0, endSec - startSec);
    const normalized = toFrameRange({ start_sec: startSec, end_sec: endSec, duration_sec: duration }, fps, totalFrames);
    return {
      ...normalized,
      open_ended: !!item.open_ended,
      classification: duration < classificationThresholdSec ? 'short' : 'long'
    };
  });

  const collapsedCount = silences.filter(item => item.presentation_collapsed).length;
  if (collapsedCount > 0) {
    addWarning(
      'frame_range_collapsed',
      `${collapsedCount} silencio(s) tienen rango de presentación vacío en frames (más cortos que un frame); se conservan los segundos exactos.`,
      { count: collapsedCount, fps }
    );
  }
  if (opts.silences !== false) {
    if (silences.length === 0 && durationSec > 3) {
      addWarning(
        'no_silences_detected',
        'No se detectaron silencios; puede haber ruido de fondo, umbral alto o ausencia de pausas. Revisar --silence-db/--silence-min antes de interpretar.',
        { noise_db: Number(noiseDb), min_duration_sec: Number(minDurationSec), duration_sec: durationSec }
      );
    }
    const silenceTotal = silences.reduce((sum, item) => sum + item.duration_sec, 0);
    const silenceRatio = durationSec > 0 ? silenceTotal / durationSec : 0;
    if (silenceRatio > 0.85) {
      addWarning(
        'excessive_silence',
        `El ${Math.round(silenceRatio * 100)}% del audio fue detectado como silencio; revisar umbral, canales o contenido.`,
        { ratio: Number(silenceRatio.toFixed(4)), silence_sec: Number(silenceTotal.toFixed(3)), duration_sec: durationSec }
      );
    }
  }

  // Segmentos de voz aproximados: complemento de los silencios dentro de [0, duration].
  const voiceSegments = [];
  const sortedSilences = [...silences].sort((a, b) => a.start_sec - b.start_sec || a.end_sec - b.end_sec);
  let cursor = 0;
  for (const silence of sortedSilences) {
    if (silence.start_sec > cursor + 1e-9) {
      voiceSegments.push({ start_sec: cursor, end_sec: silence.start_sec, duration_sec: silence.start_sec - cursor });
    }
    cursor = Math.max(cursor, silence.end_sec);
  }
  if (cursor < durationSec - 1e-9) {
    voiceSegments.push({ start_sec: cursor, end_sec: durationSec, duration_sec: durationSec - cursor });
  }
  const voiceSegmentsApprox = {
    approximate: true,
    editorial: false,
    segments: voiceSegments.map(segment => {
      const range = toFrameRange(segment, fps, totalFrames);
      return {
        ...range,
        representative_frame: secToNearestFrame((segment.start_sec + segment.end_sec) / 2, fps, totalFrames),
        approximate: true,
        editorial: false
      };
    })
  };

  return {
    file: probe.file,
    probe,
    fps,
    total_frames: totalFrames,
    loudness,
    silence_analysis: {
      noise_db: Number(noiseDb),
      min_duration_sec: Number(minDurationSec),
      classification_threshold_sec: classificationThresholdSec,
      silences
    },
    voice_segments_approx: voiceSegmentsApprox,
    approximate: true,
    editorial: false,
    warnings
  };
}

module.exports = {
  CLASSIFICATION_THRESHOLD_SEC,
  DEFAULT_NOISE_DB,
  DEFAULT_MIN_DURATION_SEC,
  secToNearestFrame,
  secRangeToFrames,
  secRangeToCoveringFrames,
  probeAudio,
  measureLoudness,
  detectSilences,
  analyzeAudioFile
};
