#!/usr/bin/env node
/**
 * QC rápido / estricto de video con perfil técnico verificable.
 *
 * Modos:
 *   - Rápido (default): una pasada ffprobe + identidad (MD5/SHA1/bytes en una
 *     sola lectura). Valida checks básicos, perfil de video/audio, streams,
 *     CFR aproximado, sincronía audio/video e identidad contra .encodes.json.
 *   - --loudness: agrega (o reutiliza si es válida) la medición ebur128 del
 *     audio del MP4 en una corrida rápida, sin activar -count_frames ni
 *     contact sheet.
 *   - --remeasure: implica --loudness e ignora la medición previa.
 *   - --decode: agrega decodificación completa con ffmpeg -f null -.
 *   - --strict: QC de lote (>2 videos); conserva conteo real de frames,
 *     loudness y contact sheet. Sigue prohibido en piezas individuales.
 *
 * Clasificación:
 *   - Checks básicos existentes (resolución, fps, duración, audio esperado):
 *     bloqueantes siempre.
 *   - Checks de perfil (codec, pix_fmt, color space/primaries/transfer, audio
 *     codec/sample_rate/channels, CFR aproximado, sincronía, streams
 *     inesperados): bloqueantes si el archivo coincide con una entrada
 *     registrada en renders/entrega/.encodes.json o si
 *     project.json → qc.expected.enforce === true; warnings en legacy/custom.
 *   - validation_status (precedencia): failed > not_validated > partial >
 *     validated.
 *
 * Mediciones de loudness:
 *   - `measureLoudness` de audio-analysis.js mide el MP4; nunca se reutiliza
 *     una medición de un WAV.
 *   - Solo se reutiliza una medición previa de renders/qc/qc_<base>.json si
 *     coinciden ruta absoluta normalizada, sha1, size_bytes, versión del
 *     medidor, parámetros del filtro, versión de FFmpeg e índice de stream de
 *     audio, y no se pasó --remeasure.
 *   - Sin umbrales configurados (CLI o project.json → qc) se informan LUFS y
 *     true peak medidos sin inventar objetivos ni declarar cumplimiento.
 *
 * El QC mide y reporta; nunca modifica el archivo de video. Solo escribe el
 * reporte JSON en renders/qc/ y, si se solicita, la hoja en renders/previews/qc/.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync, execFileSync } = require('child_process');
const { arg, flag, loadProject, computeHashes, findFfmpeg, findFfprobe, startRun } = require('./project');
const { measureLoudness } = require('./audio-analysis');
const outputProfile = require('./output-profile');
const approval = require('./approval');

const LOUDNESS_MEASUREMENT_VERSION = 1;
const LOUDNESS_FILTER = 'ebur128=peak=true';
const AUDIO_SYNC_TOLERANCE_SEC = 0.1;
const DEFAULT_OUTPUT_PROFILE = outputProfile.DEFAULT_OUTPUT_PROFILE;

const project = loadProject();
const strict = flag('strict', false);
const withContacts = flag('contacts', strict);
const loudnessFlag = flag('loudness', false);
const remeasureFlag = flag('remeasure', false);
const decodeFlag = flag('decode', false);
const loudnessRequested = loudnessFlag || remeasureFlag || strict;
const qcConfig = (project.config && project.config.qc) || {};
const expectedConfig = qcConfig.expected && typeof qcConfig.expected === 'object' && !Array.isArray(qcConfig.expected)
  ? qcConfig.expected
  : {};

function configuredThreshold(cliName, configKey) {
  const cli = arg(cliName, null);
  if (cli !== null) {
    const fromCli = Number(cli);
    if (Number.isFinite(fromCli)) return fromCli;
  }
  const rawConfig = qcConfig[configKey];
  if (rawConfig !== undefined && rawConfig !== null) {
    const fromConfig = Number(rawConfig);
    if (Number.isFinite(fromConfig)) return fromConfig;
  }
  return null;
}

const lufsTarget = configuredThreshold('lufs-target', 'lufs_target');
let lufsTolerance = configuredThreshold('lufs-tolerance', 'lufs_tolerance');
if (lufsTarget !== null && lufsTolerance === null) lufsTolerance = 1.5;
const truePeakMax = configuredThreshold('true-peak-max', 'true_peak_max');
const durationToleranceRaw = configuredThreshold('duration-tolerance', 'duration_tolerance');
const durationTolerance = durationToleranceRaw !== null ? durationToleranceRaw : 0.05;
const configuredAudioSync = Number(qcConfig.audio_sync_tolerance);
const audioSyncTolerance = Number.isFinite(configuredAudioSync) && configuredAudioSync > 0
  ? configuredAudioSync
  : AUDIO_SYNC_TOLERANCE_SEC;

const run = startRun(project, 'qc', {
  frames_total: project.frames
});
const hashes = computeHashes(project, {});
run.set({ visual_hash: hashes.visual_hash, config_hash: hashes.config_hash });
let qcPasses = 0;

function isPlainObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function parseRate(value) {
  if (!value) return null;
  const [num, den] = String(value).split('/').map(Number);
  if (!Number.isFinite(num)) return null;
  if (Number.isFinite(den) && den !== 0) return num / den;
  return num;
}

function hashFileIdentity(file) {
  const md5 = crypto.createHash('md5');
  const sha1 = crypto.createHash('sha1');
  const fd = fs.openSync(file, 'r');
  let bytes = 0;
  try {
    const buf = Buffer.alloc(1024 * 1024);
    let position = 0;
    let read;
    while ((read = fs.readSync(fd, buf, 0, buf.length, position)) > 0) {
      md5.update(buf.subarray(0, read));
      sha1.update(buf.subarray(0, read));
      position += read;
      bytes += read;
    }
  } finally {
    fs.closeSync(fd);
  }
  return {
    md5: md5.digest('hex').toUpperCase(),
    sha1: sha1.digest('hex'),
    size_bytes: bytes
  };
}

function expectedValue(key) {
  if (Object.prototype.hasOwnProperty.call(expectedConfig, key)) {
    const value = expectedConfig[key];
    if (value === null) return { disabled: true, value: null };
    return { disabled: false, value };
  }
  if (Object.prototype.hasOwnProperty.call(DEFAULT_OUTPUT_PROFILE, key)) {
    return { disabled: false, value: DEFAULT_OUTPUT_PROFILE[key] };
  }
  return { disabled: true, value: null };
}

function sameExpected(expected, actual) {
  if (typeof expected === 'number') return Number(actual) === expected;
  return String(actual === undefined || actual === null ? '' : actual) === String(expected);
}

function main() {
  const video = path.resolve(project.dir, arg('video', project.videoPath));
  const videoPathNormalized = path.resolve(video);
  const expectsAudio = !!(project.config.audio && project.config.audio.mix);

  if (!fs.existsSync(video)) throw new Error(`No existe el video: ${video}`);
  const fileSize = fs.statSync(video).size;
  if (!fileSize) throw new Error(`El video está vacío (0 bytes): ${video}`);

  const ffmpeg = findFfmpeg(project);
  const ffprobe = findFfprobe(project);

  function probe(file, opts = {}) {
    qcPasses++;
    const args = ['-v', 'error'];
    if (opts.countFrames) args.push('-count_frames');
    args.push('-show_streams', '-show_format', '-of', 'json', file);
    const result = spawnSync(ffprobe, args, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
    if (result.status !== 0) throw new Error(result.stderr || 'ffprobe falló');
    return JSON.parse(result.stdout);
  }

  function contactSheet(file, outPath) {
    const info = probe(file);
    const duration = Number(info.format.duration || 0);
    const every = Math.max(1, Math.ceil(duration / 24));
    const expected = Math.max(1, Math.ceil(duration / every));
    const cols = Math.min(5, expected);
    const rows = Math.max(1, Math.ceil(expected / cols));
    const filter = [
      `fps=1/${every}`,
      'scale=270:-2',
      `tile=${cols}x${rows}:padding=4:margin=4:color=0x111111`
    ].join(',');
    qcPasses++;
    execFileSync(ffmpeg, [
      '-hide_banner', '-loglevel', 'error', '-y',
      '-i', file, '-vf', filter, '-frames:v', '1', outPath
    ], { stdio: 'pipe' });
    return { path: outPath, every, rows };
  }

  function getFfmpegVersion() {
    const result = spawnSync(ffmpeg, ['-version'], { encoding: 'utf8' });
    if (result.error || result.status !== 0) return 'unknown';
    const first = String(result.stdout || '').split(/\r?\n/)[0].trim();
    return first || 'unknown';
  }

  // Una sola pasada de ffprobe: sin -count_frames en modo rápido.
  const info = probe(video, { countFrames: strict });
  const streams = Array.isArray(info.streams) ? info.streams : [];
  const videoStreams = streams.filter(s => s.codec_type === 'video');
  const audioStreams = streams.filter(s => s.codec_type === 'audio');
  const otherStreams = streams.filter(s => s.codec_type !== 'video' && s.codec_type !== 'audio');
  const videoStream = videoStreams[0];
  if (!videoStream) throw new Error('Integridad: el archivo no tiene stream de video.');
  const audioStream = audioStreams[0] || null;
  const frames = strict
    ? Number(videoStream.nb_read_frames || 0)
    : (Number(videoStream.nb_frames) || null);
  const duration = Number(info.format.duration || 0);
  const expected = project.frames;

  const identity = {
    md5: '',
    sha1: '',
    size_bytes: 0,
    video_path: videoPathNormalized
  };
  const hashInfo = hashFileIdentity(video);
  identity.md5 = hashInfo.md5;
  identity.sha1 = hashInfo.sha1;
  identity.size_bytes = hashInfo.size_bytes;

  const relOut = approval.projectRel(project, video);
  let encodeEntries = [];
  try {
    const registry = approval.readEncodes(project);
    encodeEntries = Array.isArray(registry.entries) ? registry.entries : [];
  } catch {
    encodeEntries = [];
  }
  const normalizedRel = String(relOut).replace(/\\/g, '/');
  const matchingEntries = encodeEntries.filter(entry => entry && String(entry.out || '').replace(/\\/g, '/') === normalizedRel);
  const encodeEntry = matchingEntries.length ? matchingEntries[matchingEntries.length - 1] : null;
  const registryArtifact = encodeEntry && isPlainObject(encodeEntry.artifact) ? encodeEntry.artifact : null;
  const registeredSha1 = registryArtifact && typeof registryArtifact.sha1 === 'string' ? registryArtifact.sha1 : null;
  const registeredBytes = registryArtifact && Number.isFinite(Number(registryArtifact.bytes)) ? Number(registryArtifact.bytes) : null;
  const sha1Match = encodeEntry ? registeredSha1 === identity.sha1 : null;
  const bytesMatch = encodeEntry ? (registeredBytes === null ? null : registeredBytes === identity.size_bytes) : null;
  const identityMatched = Boolean(encodeEntry) && sha1Match === true && bytesMatch !== false;
  const encodeMatch = {
    registry: 'renders/entrega/.encodes.json',
    entry_found: Boolean(encodeEntry),
    state: !encodeEntry ? 'unregistered' : (identityMatched ? 'matched' : 'identity_mismatch'),
    out: relOut,
    profile: encodeEntry ? (encodeEntry.profile || null) : null,
    registered_sha1: registeredSha1,
    registered_bytes: registeredBytes,
    actual_sha1: identity.sha1,
    actual_bytes: identity.size_bytes,
    sha1_match: sha1Match,
    bytes_match: bytesMatch,
    identity_verified: identityMatched
  };
  const profileEnforced = encodeMatch.state === 'matched' || expectedConfig.enforce === true;

  const checks = [];
  const blockingFailures = [];
  const fastFailures = [];

  function addCheck({ id, category, status, severity, message, expected: exp, actual, enforced }) {
    const entry = {
      id,
      category: category || String(id).split('.')[0],
      severity,
      status,
      message
    };
    if (exp !== undefined) entry.expected = exp;
    if (actual !== undefined) entry.actual = actual;
    if (enforced !== undefined) entry.enforced = enforced;
    checks.push(entry);
    if (severity === 'blocking' && status === 'fail') blockingFailures.push(message);
    return entry;
  }

  function addBasicFailure(id, category, message, expectedValueArg, actualValue) {
    fastFailures.push(message);
    addCheck({
      id,
      category,
      status: 'fail',
      severity: 'blocking',
      message,
      expected: expectedValueArg,
      actual: actualValue
    });
  }

  function addProfileCheck(id, category, exp, actual, message, options = {}) {
    const severity = profileEnforced ? 'blocking' : 'warning';
    if (options.disabled || exp === undefined || exp === null) {
      addCheck({
        id,
        category,
        status: 'not_applicable',
        severity,
        message: `${message} (check deshabilitado por configuración)`,
        enforced: profileEnforced
      });
      return;
    }
    if (options.allowMissing && (actual === undefined || actual === null || actual === '')) {
      // ffprobe puede no exponer metadatos de color aunque el stream exista;
      // se informa como no verificable (warning) y no se inventa un valor.
      addCheck({
        id,
        category,
        status: 'not_verified',
        severity: 'warning',
        message: `${message} (metadato ausente en el contenedor; no verificable)`,
        expected: exp,
        actual: null,
        enforced: profileEnforced
      });
      return;
    }
    const ok = sameExpected(exp, actual);
    if (ok) {
      addCheck({
        id,
        category,
        status: 'pass',
        severity,
        message,
        expected: exp,
        actual,
        enforced: profileEnforced
      });
      return;
    }
    addCheck({
      id,
      category,
      status: profileEnforced ? 'fail' : 'warning',
      severity,
      message: profileEnforced ? message : `${message} [warning: archivo no registrado/enforced]`,
      expected: exp,
      actual,
      enforced: profileEnforced
    });
  }

  // --- Checks básicos existentes (siempre bloqueantes) ----------------------
  const resExpected = `${project.width}x${project.height}`;
  const resActual = `${videoStream.width}x${videoStream.height}`;
  if (videoStream.width !== project.width || videoStream.height !== project.height) {
    addBasicFailure(
      'video.resolution',
      'video',
      `Resolución: ${resActual} (esperado ${resExpected})`,
      resExpected,
      resActual
    );
  } else {
    addCheck({
      id: 'video.resolution',
      category: 'video',
      status: 'pass',
      severity: 'blocking',
      message: 'Resolución correcta.',
      expected: resExpected,
      actual: resActual
    });
  }

  const fps = parseRate(videoStream.avg_frame_rate || videoStream.r_frame_rate);
  if (fps === null) {
    addBasicFailure('video.fps', 'video', 'FPS no legible en el contenedor.');
  } else if (Math.abs(fps - project.fps) > 0.01) {
    addBasicFailure(
      'video.fps',
      'video',
      `FPS: ${Number(fps.toFixed(3))} (esperado ${project.fps})`,
      project.fps,
      Number(fps.toFixed(3))
    );
  } else {
    addCheck({
      id: 'video.fps',
      category: 'video',
      status: 'pass',
      severity: 'blocking',
      message: 'FPS correcto.',
      expected: project.fps,
      actual: Number(fps.toFixed(3))
    });
  }

  if (Math.abs(duration - project.duration) > durationTolerance) {
    addBasicFailure(
      'video.duration',
      'video',
      `Duración: ${duration.toFixed(3)} s (esperado ${project.duration}, tolerancia ±${durationTolerance} s)`,
      project.duration,
      duration
    );
  } else {
    addCheck({
      id: 'video.duration',
      category: 'video',
      status: 'pass',
      severity: 'blocking',
      message: 'Duración correcta.',
      expected: project.duration,
      actual: duration
    });
  }

  if (strict) {
    if (frames !== expected) {
      addCheck({
        id: 'video.frames',
        category: 'video',
        status: 'fail',
        severity: 'blocking',
        message: `Frames: ${frames} (esperado ${expected})`,
        expected,
        actual: frames
      });
    } else {
      addCheck({
        id: 'video.frames',
        category: 'video',
        status: 'pass',
        severity: 'blocking',
        message: 'Conteo real de frames correcto.',
        expected,
        actual: frames
      });
    }
  } else {
    addCheck({
      id: 'video.frames',
      category: 'video',
      status: 'not_executed',
      severity: 'warning',
      message: 'Conteo real de frames no ejecutado en modo rápido.'
    });
  }

  if (expectsAudio && !audioStream) {
    addBasicFailure('audio.expected', 'audio', 'Falta la pista de audio esperada (project.json → audio.mix).');
  } else if (expectsAudio && audioStream) {
    addCheck({
      id: 'audio.expected',
      category: 'audio',
      status: 'pass',
      severity: 'blocking',
      message: 'Pista de audio esperada presente.'
    });
  } else {
    addCheck({
      id: 'audio.expected',
      category: 'audio',
      status: 'not_applicable',
      severity: 'warning',
      message: 'Sin mezcla configurada en project.json → audio.mix.'
    });
  }
  if (audioStream && (!Number(audioStream.sample_rate) || !Number(audioStream.channels))) {
    addBasicFailure('audio.valid', 'audio', 'Pista de audio inválida (sample rate o canales ilegibles).');
  } else if (audioStream) {
    addCheck({
      id: 'audio.valid',
      category: 'audio',
      status: 'pass',
      severity: 'blocking',
      message: 'Pista de audio legible.'
    });
  }

  // --- Perfil de video ------------------------------------------------------
  const avgRate = parseRate(videoStream.avg_frame_rate);
  const rRate = parseRate(videoStream.r_frame_rate);
  const cfrApproximate = avgRate !== null && rRate !== null && Math.abs(avgRate - rRate) <= 0.001;
  if (avgRate === null || rRate === null) {
    addCheck({
      id: 'video.cfr',
      category: 'video',
      status: 'not_verified',
      severity: profileEnforced ? 'blocking' : 'warning',
      message: 'CFR aproximado no verificable desde metadatos de ffprobe.'
    });
  } else if (cfrApproximate) {
    addCheck({
      id: 'video.cfr',
      category: 'video',
      status: 'pass',
      severity: profileEnforced ? 'blocking' : 'warning',
      message: 'CFR aproximado (avg_frame_rate ≈ r_frame_rate; solo metadatos ffprobe).',
      expected: 'CFR aproximado',
      actual: `${videoStream.avg_frame_rate} / ${videoStream.r_frame_rate}`,
      enforced: profileEnforced
    });
  } else {
    addCheck({
      id: 'video.cfr',
      category: 'video',
      status: profileEnforced ? 'fail' : 'warning',
      severity: profileEnforced ? 'blocking' : 'warning',
      message: `CFR aproximado: avg_frame_rate ${videoStream.avg_frame_rate} != r_frame_rate ${videoStream.r_frame_rate} (solo metadatos ffprobe).`,
      expected: 'CFR aproximado',
      actual: `${videoStream.avg_frame_rate} / ${videoStream.r_frame_rate}`,
      enforced: profileEnforced
    });
  }

  const profileFields = [
    { key: 'video_codec', id: 'video.codec', label: 'Códec de video', actual: videoStream.codec_name, allowMissing: false },
    { key: 'pix_fmt', id: 'video.pix_fmt', label: 'Pixel format', actual: videoStream.pix_fmt, allowMissing: false },
    { key: 'color_space', id: 'video.color_space', label: 'Color space', actual: videoStream.color_space, allowMissing: true },
    { key: 'color_primaries', id: 'video.color_primaries', label: 'Color primaries', actual: videoStream.color_primaries, allowMissing: true },
    { key: 'color_transfer', id: 'video.color_transfer', label: 'Color transfer', actual: videoStream.color_transfer, allowMissing: true }
  ];
  for (const field of profileFields) {
    const expectedField = expectedValue(field.key);
    addProfileCheck(
      field.id,
      'video',
      expectedField.value,
      field.actual,
      `${field.label}: ${field.actual === undefined || field.actual === null ? '(ausente)' : field.actual} (esperado ${expectedField.value})`,
      { disabled: expectedField.disabled, allowMissing: field.allowMissing }
    );
  }

  const unexpected = [];
  if (videoStreams.length > 1) unexpected.push(`video×${videoStreams.length}`);
  if (expectsAudio && audioStreams.length > 1) unexpected.push(`audio×${audioStreams.length}`);
  if (!expectsAudio && audioStreams.length > 0) unexpected.push(`audio×${audioStreams.length} (no configurado)`);
  if (otherStreams.length > 0) {
    const counts = {};
    for (const s of otherStreams) counts[s.codec_type] = (counts[s.codec_type] || 0) + 1;
    for (const [type, count] of Object.entries(counts)) unexpected.push(`${type}×${count}`);
  }
  if (unexpected.length) {
    addCheck({
      id: 'video.streams',
      category: 'video',
      status: profileEnforced ? 'fail' : 'warning',
      severity: profileEnforced ? 'blocking' : 'warning',
      message: `Streams inesperados: ${unexpected.join(', ')}.`,
      expected: '1 video' + (expectsAudio ? ' + 1 audio' : ''),
      actual: streams.map(s => s.codec_type).join(', '),
      enforced: profileEnforced
    });
  } else {
    addCheck({
      id: 'video.streams',
      category: 'video',
      status: 'pass',
      severity: profileEnforced ? 'blocking' : 'warning',
      message: 'Streams esperados.',
      enforced: profileEnforced
    });
  }

  // --- Perfil de audio ------------------------------------------------------
  if (audioStream) {
    const audioFields = [
      { key: 'audio_codec', id: 'audio.codec', label: 'Códec de audio', actual: audioStream.codec_name, category: 'audio' },
      { key: 'audio_sample_rate', id: 'audio.sample_rate', label: 'Sample rate de audio', actual: Number(audioStream.sample_rate), category: 'audio' },
      { key: 'audio_channels', id: 'audio.channels', label: 'Canales de audio', actual: Number(audioStream.channels), category: 'audio' }
    ];
    for (const field of audioFields) {
      const expectedField = expectedValue(field.key);
      addProfileCheck(
        field.id,
        field.category,
        expectedField.value,
        field.actual,
        `${field.label}: ${field.actual} (esperado ${expectedField.value})`,
        { disabled: expectedField.disabled }
      );
    }
    const videoDuration = Number(videoStream.duration);
    const audioDuration = Number(audioStream.duration);
    if (Number.isFinite(videoDuration) && Number.isFinite(audioDuration) && videoDuration > 0 && audioDuration > 0) {
      const syncDelta = Math.abs(audioDuration - videoDuration);
      const syncOk = syncDelta <= audioSyncTolerance;
      addCheck({
        id: 'audio.sync',
        category: 'audio',
        status: syncOk ? (profileEnforced ? 'pass' : 'pass') : (profileEnforced ? 'fail' : 'warning'),
        severity: profileEnforced ? 'blocking' : 'warning',
        message: `Sincronía audio/video: delta ${Number(syncDelta.toFixed(4))} s (tolerancia ±${audioSyncTolerance} s).`,
        expected: `≤ ${audioSyncTolerance} s`,
        actual: Number(syncDelta.toFixed(4)),
        enforced: profileEnforced
      });
    } else {
      addCheck({
        id: 'audio.sync',
        category: 'audio',
        status: 'not_verified',
        severity: profileEnforced ? 'blocking' : 'warning',
        message: 'Sincronía audio/video no verificable desde duraciones de stream.',
        enforced: profileEnforced
      });
    }
  } else {
    addCheck({
      id: 'audio.codec',
      category: 'audio',
      status: 'not_applicable',
      severity: profileEnforced ? 'blocking' : 'warning',
      message: 'Sin pista de audio.',
      enforced: profileEnforced
    });
    addCheck({
      id: 'audio.sync',
      category: 'audio',
      status: 'not_applicable',
      severity: profileEnforced ? 'blocking' : 'warning',
      message: 'Sin pista de audio.',
      enforced: profileEnforced
    });
  }

  // --- Identidad / registro -------------------------------------------------
  addCheck({
    id: 'integrity.identity',
    category: 'integrity',
    status: 'pass',
    severity: 'blocking',
    message: `Identidad calculada (MD5 ${identity.md5}, SHA1 ${identity.sha1.slice(0, 12)}…, ${identity.size_bytes} bytes).`,
    actual: { md5: identity.md5, sha1: identity.sha1, size_bytes: identity.size_bytes }
  });
  addCheck({
    id: 'integrity.encode_match',
    category: 'integrity',
    status: encodeMatch.state === 'matched' ? 'pass' : (encodeMatch.state === 'unregistered' ? 'not_verified' : 'fail'),
    severity: 'warning',
    message: encodeMatch.state === 'matched'
      ? 'El archivo coincide con la entrada registrada en .encodes.json.'
      : (encodeMatch.state === 'unregistered'
        ? 'El archivo no está registrado en .encodes.json (no equivale a discrepancia de identidad).'
        : 'La entrada de .encodes.json coincide en ruta pero la identidad (SHA1/bytes) no coincide.'),
    actual: { state: encodeMatch.state, sha1_match: sha1Match, bytes_match: bytesMatch },
    enforced: profileEnforced
  });

  // --- Loudness (medición/reutilización) ------------------------------------
  const audioStreamIndex = audioStream && Number.isInteger(audioStream.index) ? audioStream.index : null;
  const reportPath = path.join(project.qcDir, `qc_${path.basename(video, '.mp4')}.json`);
  let previousReport = null;
  if (loudnessRequested && audioStream) {
    try {
      if (fs.existsSync(reportPath)) previousReport = JSON.parse(fs.readFileSync(reportPath, 'utf8'));
    } catch {
      previousReport = null;
    }
  }
  const currentFfmpegVersion = loudnessRequested && audioStream ? getFfmpegVersion() : null;

  function reusablePreviousMeasurement(prev) {
    if (!prev || !prev.measurements || !isPlainObject(prev.measurements.loudness)) return null;
    const m = prev.measurements.loudness;
    if (!m || (m.status !== 'measured' && m.status !== 'reused')) return null;
    if (m.measured !== true) return null;
    if (m.version !== LOUDNESS_MEASUREMENT_VERSION) return null;
    if (!isPlainObject(m.params) || m.params.filter !== LOUDNESS_FILTER) return null;
    if (!isPlainObject(m.tool) || m.tool.ffmpeg_version !== currentFfmpegVersion) return null;
    const prevPath = m.video_path
      ? path.resolve(m.video_path)
      : (prev.video ? path.resolve(project.dir, prev.video) : null);
    if (!prevPath || prevPath !== videoPathNormalized) return null;
    if (m.sha1 !== identity.sha1) return null;
    if (Number(m.size_bytes) !== identity.size_bytes) return null;
    if (m.audio_stream_index !== audioStreamIndex) return null;
    if (typeof m.lufs !== 'number' || !Number.isFinite(m.lufs)) return null;
    if (typeof m.true_peak_dbfs !== 'number' || !Number.isFinite(m.true_peak_dbfs)) return null;
    return m;
  }

  let loudnessMeasurement;
  if (!audioStream) {
    loudnessMeasurement = {
      status: 'not_applicable',
      measured: false,
      measured_in_this_run: false,
      reused: false,
      version: LOUDNESS_MEASUREMENT_VERSION,
      tool: null,
      params: { filter: LOUDNESS_FILTER },
      measured_at: null,
      video_path: videoPathNormalized,
      sha1: identity.sha1,
      size_bytes: identity.size_bytes,
      audio_stream_index: null,
      lufs: null,
      true_peak_dbfs: null
    };
  } else if (!loudnessRequested) {
    loudnessMeasurement = {
      status: 'omitted',
      measured: false,
      measured_in_this_run: false,
      reused: false,
      version: LOUDNESS_MEASUREMENT_VERSION,
      tool: null,
      params: { filter: LOUDNESS_FILTER },
      measured_at: null,
      video_path: videoPathNormalized,
      sha1: identity.sha1,
      size_bytes: identity.size_bytes,
      audio_stream_index: audioStreamIndex,
      lufs: null,
      true_peak_dbfs: null
    };
  } else {
    const previous = !remeasureFlag ? reusablePreviousMeasurement(previousReport) : null;
    if (previous) {
      loudnessMeasurement = {
        ...previous,
        status: 'reused',
        measured: true,
        measured_in_this_run: false,
        reused: true,
        video_path: videoPathNormalized,
        sha1: identity.sha1,
        size_bytes: identity.size_bytes,
        audio_stream_index: audioStreamIndex
      };
    } else {
      const measuredAt = new Date().toISOString();
      try {
        qcPasses++;
        const measured = measureLoudness(project, video);
        if (measured.measured && typeof measured.lufs === 'number' && typeof measured.true_peak_dbfs === 'number') {
          loudnessMeasurement = {
            status: 'measured',
            measured: true,
            measured_in_this_run: true,
            reused: false,
            version: LOUDNESS_MEASUREMENT_VERSION,
            tool: { ffmpeg_version: currentFfmpegVersion },
            params: { filter: LOUDNESS_FILTER },
            measured_at: measuredAt,
            video_path: videoPathNormalized,
            sha1: identity.sha1,
            size_bytes: identity.size_bytes,
            audio_stream_index: audioStreamIndex,
            lufs: measured.lufs,
            true_peak_dbfs: measured.true_peak_dbfs
          };
        } else {
          loudnessMeasurement = {
            status: 'failed',
            measured: false,
            measured_in_this_run: true,
            reused: false,
            version: LOUDNESS_MEASUREMENT_VERSION,
            tool: { ffmpeg_version: currentFfmpegVersion },
            params: { filter: LOUDNESS_FILTER },
            measured_at: measuredAt,
            video_path: videoPathNormalized,
            sha1: identity.sha1,
            size_bytes: identity.size_bytes,
            audio_stream_index: audioStreamIndex,
            lufs: null,
            true_peak_dbfs: null,
            error: 'No se pudieron leer LUFS/true peak del audio.'
          };
        }
      } catch (error) {
        loudnessMeasurement = {
          status: 'failed',
          measured: false,
          measured_in_this_run: true,
          reused: false,
          version: LOUDNESS_MEASUREMENT_VERSION,
          tool: { ffmpeg_version: currentFfmpegVersion },
          params: { filter: LOUDNESS_FILTER },
          measured_at: measuredAt,
          video_path: videoPathNormalized,
          sha1: identity.sha1,
          size_bytes: identity.size_bytes,
          audio_stream_index: audioStreamIndex,
          lufs: null,
          true_peak_dbfs: null,
          error: error.message || String(error)
        };
      }
    }
  }

  const levels = {
    lufs: loudnessMeasurement.lufs,
    truePeakDbfs: loudnessMeasurement.true_peak_dbfs
  };
  const loudnessAvailable = loudnessMeasurement.status === 'measured' || loudnessMeasurement.status === 'reused';

  if (!audioStream) {
    addCheck({
      id: 'audio.loudness',
      category: 'audio',
      status: 'not_applicable',
      severity: 'warning',
      message: 'Sin pista de audio: loudness/true peak no aplicable.'
    });
  } else if (!loudnessRequested) {
    addCheck({
      id: 'audio.loudness',
      category: 'audio',
      status: 'not_executed',
      severity: 'warning',
      message: 'Medición de loudness/true peak no ejecutada (usar --loudness).'
    });
  } else if (loudnessMeasurement.status === 'measured' || loudnessMeasurement.status === 'reused') {
    addCheck({
      id: 'audio.loudness',
      category: 'audio',
      status: 'pass',
      severity: 'blocking',
      message: loudnessMeasurement.status === 'reused'
        ? `Loudness/true peak reutilizados de medición previa válida: ${levels.lufs} LUFS / ${levels.truePeakDbfs} dBTP.`
        : `Loudness/true peak medidos: ${levels.lufs} LUFS / ${levels.truePeakDbfs} dBTP.`,
      actual: { lufs: levels.lufs, true_peak_dbfs: levels.truePeakDbfs, reused: loudnessMeasurement.reused }
    });
  } else {
    addCheck({
      id: 'audio.loudness',
      category: 'audio',
      status: 'fail',
      severity: 'blocking',
      message: strict
        ? 'Loudness integrado no medible en una pista de audio presente.'
        : `No se pudo medir loudness/true peak${loudnessMeasurement.error ? `: ${loudnessMeasurement.error}` : '.'}`
    });
  }

  if (audioStream && loudnessAvailable) {
    if (lufsTarget === null) {
      addCheck({
        id: 'audio.loudness_target',
        category: 'audio',
        status: 'not_applicable',
        severity: 'warning',
        message: `Sin objetivo LUFS configurado; solo se informa el valor medido (${levels.lufs} LUFS).`,
        actual: levels.lufs
      });
    } else if (levels.lufs === null || Math.abs(levels.lufs - lufsTarget) > lufsTolerance) {
      addCheck({
        id: 'audio.loudness_target',
        category: 'audio',
        status: 'fail',
        severity: 'blocking',
        message: `Loudness: ${levels.lufs} LUFS (objetivo ${lufsTarget} ±${lufsTolerance})`,
        expected: `${lufsTarget} ±${lufsTolerance}`,
        actual: levels.lufs
      });
    } else {
      addCheck({
        id: 'audio.loudness_target',
        category: 'audio',
        status: 'pass',
        severity: 'blocking',
        message: `Loudness dentro del objetivo (${lufsTarget} ±${lufsTolerance} LUFS).`,
        expected: `${lufsTarget} ±${lufsTolerance}`,
        actual: levels.lufs
      });
    }
    if (truePeakMax === null) {
      addCheck({
        id: 'audio.true_peak_target',
        category: 'audio',
        status: 'not_applicable',
        severity: 'warning',
        message: `Sin máximo de true peak configurado; solo se informa el valor medido (${levels.truePeakDbfs} dBTP).`,
        actual: levels.truePeakDbfs
      });
    } else if (levels.truePeakDbfs !== null && levels.truePeakDbfs > truePeakMax) {
      addCheck({
        id: 'audio.true_peak_target',
        category: 'audio',
        status: 'fail',
        severity: 'blocking',
        message: `True peak: ${levels.truePeakDbfs} dBTP (máximo ${truePeakMax})`,
        expected: `≤ ${truePeakMax}`,
        actual: levels.truePeakDbfs
      });
    } else {
      addCheck({
        id: 'audio.true_peak_target',
        category: 'audio',
        status: 'pass',
        severity: 'blocking',
        message: `True peak dentro del máximo (${truePeakMax} dBTP).`,
        expected: `≤ ${truePeakMax}`,
        actual: levels.truePeakDbfs
      });
    }
  } else if (audioStream) {
    for (const metric of [
      { id: 'audio.loudness_target', target: lufsTarget, label: 'objetivo LUFS' },
      { id: 'audio.true_peak_target', target: truePeakMax, label: 'máximo true peak' }
    ]) {
      addCheck({
        id: metric.id,
        category: 'audio',
        status: metric.target === null ? 'not_applicable' : 'not_executed',
        severity: 'warning',
        message: metric.target === null
          ? `Sin ${metric.label} configurado.`
          : `${metric.label} configurado pero loudness no medido.`
      });
    }
  } else {
    addCheck({
      id: 'audio.loudness_target',
      category: 'audio',
      status: 'not_applicable',
      severity: 'warning',
      message: 'Sin pista de audio.'
    });
    addCheck({
      id: 'audio.true_peak_target',
      category: 'audio',
      status: 'not_applicable',
      severity: 'warning',
      message: 'Sin pista de audio.'
    });
  }

  // --- Decode completo opcional ---------------------------------------------
  let decodeChecked = false;
  let decodeOk = null;
  if (decodeFlag) {
    decodeChecked = true;
    qcPasses++;
    const decodeResult = spawnSync(ffmpeg, ['-v', 'error', '-nostdin', '-i', video, '-f', 'null', '-'], {
      encoding: 'utf8',
      maxBuffer: 32 * 1024 * 1024
    });
    const decodeError = `${decodeResult.stderr || ''}`.trim();
    decodeOk = decodeResult.status === 0 && !decodeError;
    if (decodeOk) {
      addCheck({
        id: 'integrity.decode',
        category: 'integrity',
        status: 'pass',
        severity: 'blocking',
        message: 'Decodificación completa verificada.'
      });
    } else {
      const detail = decodeError.split(/\r?\n/).filter(Boolean).slice(-1)[0] || `exit ${decodeResult.status}`;
      addCheck({
        id: 'integrity.decode',
        category: 'integrity',
        status: 'fail',
        severity: 'blocking',
        message: `Decodificación fallida: ${detail}`,
        actual: detail
      });
    }
  } else {
    addCheck({
      id: 'integrity.decode',
      category: 'integrity',
      status: 'not_executed',
      severity: 'warning',
      message: 'Decodificación completa no ejecutada (usar --decode).'
    });
  }

  // --- Warnings legacy + checks ---------------------------------------------
  const warnings = [];
  if (!audioStream) warnings.push('Sin pista de audio (loudness/true peak: no aplicable)');
  if (!strict) warnings.push('QC rápido: sin conteo de frames ni análisis de loudness (usar --strict sólo para lotes).');
  const seenWarnings = new Set(warnings);
  for (const check of checks) {
    if (check.severity === 'warning' && ['warning', 'fail', 'not_executed', 'not_verified'].includes(check.status)) {
      if (!seenWarnings.has(check.message)) {
        seenWarnings.add(check.message);
        warnings.push(check.message);
      }
    }
  }

  // Contact sheet opcional (por defecto sólo en estricto).
  let contacts = null;
  if (withContacts) {
    const previewDir = path.join(project.previewDir, 'qc');
    fs.mkdirSync(previewDir, { recursive: true });
    try {
      contacts = contactSheet(video, path.join(previewDir, 'contact_sheet.png'));
    } catch (error) {
      warnings.push(`Contact sheet: ${error.message.split('\n')[0]}`);
    }
  }

  // --- validation_status (precedencia: failed > not_validated > partial > validated)
  let validationStatus;
  if (blockingFailures.length > 0) {
    validationStatus = 'failed';
  } else if (encodeMatch.state !== 'matched') {
    validationStatus = 'not_validated';
  } else if (audioStream && loudnessMeasurement.status === 'omitted') {
    validationStatus = 'partial';
  } else {
    validationStatus = 'validated';
  }

  const strictFailures = strict ? [...blockingFailures] : [];
  const legacyFastFailures = strict ? [...fastFailures] : [...blockingFailures];

  const report = {
    schema_version: 2,
    validation_status: validationStatus,
    mode: strict ? 'strict' : 'fast',
    strict,
    project: project.config.name,
    video: path.relative(project.dir, video),
    width: videoStream.width,
    height: videoStream.height,
    fps: videoStream.r_frame_rate,
    cfr_frame_rate: videoStream.avg_frame_rate,
    cfr_approximate: cfrApproximate,
    frames,
    expected_frames: expected,
    duration_sec: duration,
    expected_duration_sec: project.duration,
    duration_tolerance_sec: durationTolerance,
    video_codec: videoStream.codec_name,
    pix_fmt: videoStream.pix_fmt,
    color_space: videoStream.color_space,
    color_primaries: videoStream.color_primaries,
    color_transfer: videoStream.color_transfer,
    audio: audioStream ? {
      codec: audioStream.codec_name,
      sample_rate: Number(audioStream.sample_rate),
      channels: Number(audioStream.channels),
      stream_index: audioStreamIndex
    } : null,
    audio_expected: expectsAudio,
    audio_sync_delta_sec: audioStream && Number.isFinite(Number(videoStream.duration)) && Number.isFinite(Number(audioStream.duration))
      ? Number(Math.abs(Number(audioStream.duration) - Number(videoStream.duration)).toFixed(4))
      : null,
    audio_sync_tolerance_sec: audioSyncTolerance,
    loudness_lufs: levels.lufs,
    loudness_measured: loudnessAvailable,
    loudness_applicable: !!audioStream,
    lufs_target: lufsTarget,
    lufs_tolerance: lufsTolerance,
    true_peak_dbfs: levels.truePeakDbfs,
    true_peak_max_dbfs: truePeakMax,
    size_bytes: identity.size_bytes,
    bitrate_bps: Number(info.format.bit_rate),
    md5: identity.md5,
    sha1: identity.sha1,
    identity,
    identity_verified: encodeMatch.state === 'matched',
    encode_match: encodeMatch,
    expected: {
      enforce: expectedConfig.enforce === true,
      profile_enforced: profileEnforced,
      video_codec: expectedValue('video_codec').value,
      pix_fmt: expectedValue('pix_fmt').value,
      color_space: expectedValue('color_space').value,
      color_primaries: expectedValue('color_primaries').value,
      color_transfer: expectedValue('color_transfer').value,
      audio_codec: expectedValue('audio_codec').value,
      audio_sample_rate: expectedValue('audio_sample_rate').value,
      audio_channels: expectedValue('audio_channels').value
    },
    measurements: {
      loudness: loudnessMeasurement
    },
    checks,
    decode_checked: decodeChecked,
    decode_ok: decodeOk,
    fast_failures: legacyFastFailures,
    strict_failures: strictFailures,
    blocking_failures: [...blockingFailures],
    warnings
  };

  fs.mkdirSync(project.qcDir, { recursive: true });
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2));

  console.log(`\n${report.video}  ·  QC ${strict ? 'estricto' : 'rápido (ffprobe)'}`);
  console.log(`  ${frames ? `${frames} frames · ` : ''}${duration.toFixed(3)} s · ${report.width}x${report.height} · ${report.fps}`);
  console.log(`  ${String(report.video_codec).toUpperCase()} ${report.pix_fmt} ${report.color_space || ''}`.trimEnd());
  if (report.audio) console.log(`  Audio ${String(report.audio.codec).toUpperCase()} ${report.audio.sample_rate} Hz · ${report.audio.channels} ch`);
  else if (report.audio_expected) console.log('  Audio: falta la pista esperada');
  if (loudnessAvailable) console.log(`  ${report.loudness_lufs ?? '—'} LUFS · ${report.true_peak_dbfs ?? '—'} dBTP`);
  console.log(`  Identidad: MD5 ${report.md5} · SHA1 ${report.sha1}`);
  console.log(`  Encode match: ${encodeMatch.state} · validación: ${validationStatus}`);
  console.log(`  ${report.size_bytes} bytes · ${report.bitrate_bps} bps`);
  if (report.warnings.length) {
    console.log('\n  Avisos:');
    for (const warning of report.warnings) console.log(`   - ${warning}`);
  }
  if (legacyFastFailures.length) {
    console.log('\n  Fallas:');
    for (const failure of legacyFastFailures) console.log(`   - ${failure}`);
  }
  if (strictFailures.length) {
    console.log('\n  Fallas estrictas:');
    for (const failure of strictFailures) console.log(`   - ${failure}`);
  }
  console.log(`\n  Reporte: ${path.relative(process.cwd(), reportPath)}`);
  if (contacts) console.log(`  Contact sheet: ${path.relative(process.cwd(), contacts.path)}`);

  run.set({ qc_passes: qcPasses });
  const failures = blockingFailures;
  if (failures.length) {
    run.finish('error', { qc_passes: qcPasses, exit_code: 1, error: failures.join('; ') });
    process.exit(1);
  }
  run.finish('ok', { qc_passes: qcPasses });
}

try {
  main();
} catch (err) {
  run.finish('error', { qc_passes: qcPasses, exit_code: 1, error: err.message || String(err) });
  console.error(err.message || err);
  process.exit(1);
}
