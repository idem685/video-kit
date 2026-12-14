#!/usr/bin/env node
/**
 * Multiplexa un audio aprobado sobre un MP4 master existente sin re-renderizar.
 *
 * Uso:
 *   node kit/mux-audio.js --project projects/mi-video
 *   node kit/mux-audio.js --project projects/mi-video --audio audio/mixes/mix_B.wav
 *   node kit/mux-audio.js --project projects/mi-video --out renders/entrega/final.mp4
 *   node kit/mux-audio.js --project projects/mi-video --replace
 *
 * El video se copia tal cual (-c:v copy). Solo se recodifica el audio a AAC.
 * Toda salida se registra en renders/entrega/.encodes.json + <salida>.encode.json
 * con operation: "mux". Sin --replace, la salida por defecto es <video>_audio.mp4.
 *
 * --replace reemplaza el destino (por defecto el video de entrada / outputs.video)
 * con un procedimiento recuperable en Windows:
 *   temporal en el mismo directorio -> verificación ffprobe + SHA1/bytes ->
 *   master anterior a .bak -> temporal al destino -> registro .encodes.json +
 *   sidecar -> recién entonces se elimina .bak. Ante cualquier fallo se intenta
 *   conservar/restaurar el master anterior y se informa explícitamente.
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { arg, flag, loadProject, findFfmpeg, findFfprobe } = require('./project');
const approval = require('./approval');

const project = loadProject();
const video = path.resolve(project.dir, arg('video', project.videoPath));
const configuredAudio = project.config.audio && project.config.audio.mix;
const audioArg = arg('audio', null);
const audio = path.resolve(project.dir, audioArg || configuredAudio || '');
const bitrate = arg('bitrate', '192k');
const replace = flag('replace', false);
const outArg = arg('out', null);

function fail(message) {
  console.error(`Mux abortado: ${message}`);
  process.exit(1);
}

function removeFileIfExists(file) {
  if (!file) return;
  try {
    if (fs.existsSync(file) && fs.statSync(file).isFile()) fs.unlinkSync(file);
  } catch {}
}

function readFileSnapshot(file) {
  try {
    const stat = fs.statSync(file);
    if (!stat.isFile()) return { exists: true, fileLike: false, content: null };
    return { exists: true, fileLike: true, content: fs.readFileSync(file) };
  } catch {
    return { exists: false, fileLike: false, content: null };
  }
}

function restoreFileSnapshot(file, snapshot) {
  if (!snapshot.exists) {
    if (fs.existsSync(file) && fs.statSync(file).isFile()) fs.unlinkSync(file);
    return;
  }
  if (!snapshot.fileLike) return;
  fs.writeFileSync(file, snapshot.content);
}

function errorCode(error) {
  return error && error.code ? error.code : (error && error.message ? error.message : String(error));
}

if (!fs.existsSync(video) || !fs.statSync(video).isFile()) throw new Error(`No existe el video master: ${video}`);
if (!configuredAudio && !audioArg) {
  throw new Error('Falta el audio. Pasá --audio o configurá project.json → audio.mix.');
}
if (!fs.existsSync(audio) || !fs.statSync(audio).isFile()) throw new Error(`No existe el audio: ${audio}`);

// Gate: el mux cambia el resultado audiovisual. Sólo se permite si el draft
// aprobado ya incluía exactamente esta mezcla. Si cambió el audio, hay que
// re-encodear el draft y pedir una nueva aprobación explícita.
const gate = approval.checkStage(project, approval.DRAFT, { audio: path.relative(project.dir, audio) });
if (!gate.ok) {
  console.error('\nGATE DRAFT — mux bloqueado');
  console.error(gate.message);
  process.exit(1);
}

const sourceVideoSha1 = approval.sha1File(video);
const sourceVideoRel = approval.projectRel(project, video);
const parsed = path.parse(video);
const defaultOut = path.join(parsed.dir, `${parsed.name}_audio${parsed.ext || '.mp4'}`);
const finalOut = replace
  ? (outArg ? path.resolve(project.dir, outArg) : video)
  : path.resolve(project.dir, outArg || defaultOut);
const finalRel = approval.projectRel(project, finalOut);
const canonicalRel = approval.projectRel(project, project.videoPath);

if (!replace && path.resolve(finalOut) === path.resolve(video)) {
  throw new Error('--out no puede ser igual al video de entrada. Usá --out distinto o --replace para reemplazar el master de forma segura.');
}
fs.mkdirSync(path.dirname(finalOut), { recursive: true });

const stamp = `${process.pid}-${Date.now()}`;
const tempOut = `${finalOut}.tmp-${stamp}.mp4`;
const bakOut = `${finalOut}.bak-${stamp}.mp4`;

function ffmpegArgs(output) {
  return [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-i', video,
    '-i', audio,
    '-map', '0:v:0',
    '-map', '1:a:0',
    '-c:v', 'copy',
    '-c:a', 'aac',
    '-b:a', bitrate,
    '-ar', '48000',
    '-movflags', '+faststart',
    '-shortest',
    output
  ];
}

function probeTemp(file) {
  const result = spawnSync(findFfprobe(project), [
    '-v', 'error',
    '-show_entries', 'format=duration:stream=codec_type,codec_name,width,height',
    '-of', 'json',
    file
  ], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  if (result.error || result.status !== 0) {
    const detail = String(result.stderr || '').trim().split(/\r?\n/).filter(Boolean).slice(-1)[0]
      || (result.error ? result.error.message : `exit ${result.status}`);
    throw new Error(`ffprobe rechazó el temporal mux: ${detail}`);
  }
  let info;
  try {
    info = JSON.parse(result.stdout);
  } catch {
    throw new Error('ffprobe devolvió JSON inválido para el temporal mux.');
  }
  const streams = Array.isArray(info.streams) ? info.streams : [];
  const videoStream = streams.find(s => s.codec_type === 'video');
  const audioStream = streams.find(s => s.codec_type === 'audio');
  const duration = Number(info.format && info.format.duration);
  if (!videoStream || !audioStream) throw new Error('El temporal mux no contiene video y audio válidos.');
  if (!Number.isFinite(duration) || duration <= 0) throw new Error('El temporal mux tiene duración inválida (<= 0).');
  return {
    duration_sec: duration,
    width: Number(videoStream.width) || null,
    height: Number(videoStream.height) || null
  };
}

const audioRel = path.relative(project.dir, audio);
const resolvedAudio = approval.resolveAudio(project, audioRel);
const audioMeta = resolvedAudio && !resolvedAudio.missing
  ? { rel: resolvedAudio.rel, sha1: resolvedAudio.sha1, bytes: resolvedAudio.bytes }
  : (gate.context && gate.context.audio ? gate.context.audio : null);

console.log(`Mux: ${path.relative(process.cwd(), video)} + ${path.relative(process.cwd(), audio)}`);
console.log(`  video: copy · audio: AAC ${bitrate} · 48 kHz${replace ? ' · --replace seguro' : ''}`);

// Paso 2: generar en temporal del mismo directorio.
const ffmpegResult = spawnSync(findFfmpeg(project), ffmpegArgs(tempOut), {
  encoding: 'utf8',
  maxBuffer: 64 * 1024 * 1024
});
if (ffmpegResult.error || ffmpegResult.status !== 0) {
  removeFileIfExists(tempOut);
  const detail = ffmpegResult.error
    ? ffmpegResult.error.message
    : (String(ffmpegResult.stderr || '').trim().split(/\r?\n/).filter(Boolean).slice(-1)[0] || `exit ${ffmpegResult.status}`);
  fail(`FFmpeg falló al generar el mux; el original quedó intacto. ${detail}`);
}

// Paso 3: verificar temporal (ffprobe + SHA1/bytes).
let tempProbe;
let tempSha1;
let tempBytes;
try {
  tempProbe = probeTemp(tempOut);
  const stat = fs.statSync(tempOut);
  if (!stat.size) throw new Error('El temporal mux está vacío (0 bytes).');
  tempSha1 = approval.sha1File(tempOut);
  tempBytes = stat.size;
} catch (error) {
  removeFileIfExists(tempOut);
  fail(`Verificación del temporal fallida; el original quedó intacto. ${error.message}`);
}

// Snapshot del registro para poder restaurarlo si falla la escritura.
const registryPath = approval.encodeRegistryPath(project);
const entryOut = approval.projectRel(project, finalOut);
const sidecarPath = path.join(project.dir, `${entryOut}.encode.json`);
const registrySnapshot = readFileSnapshot(registryPath);
const sidecarSnapshot = readFileSnapshot(sidecarPath);

// Paso 4: mover master anterior a respaldo si el destino ya existe.
let hasBackup = false;
if (fs.existsSync(finalOut)) {
  try {
    fs.renameSync(finalOut, bakOut);
    hasBackup = true;
  } catch (error) {
    removeFileIfExists(tempOut);
    fail(`No se pudo mover el master anterior a respaldo (${errorCode(error)}): ${finalOut}. Original intacto; cerrá reproductores que lo usen y reintentá.`);
  }
}

// Paso 5: renombrar temporal nuevo al destino final.
try {
  fs.renameSync(tempOut, finalOut);
} catch (error) {
  removeFileIfExists(tempOut);
  let restoreMessage = 'sin respaldo previo';
  if (hasBackup) {
    try {
      fs.renameSync(bakOut, finalOut);
      hasBackup = false;
      restoreMessage = 'master anterior restaurado';
    } catch (restoreError) {
      restoreMessage = `restauración del master anterior FALLÓ (${errorCode(restoreError)}); respaldo conservado en ${path.basename(bakOut)}`;
    }
  }
  fail(`No se pudo colocar el nuevo master en ${finalOut} (${errorCode(error)}): ${restoreMessage}.`);
}

const frameCtx = gate.context || {};
const frames = frameCtx.frames || {};
const evidence = frameCtx.evidence || {};
const visualHash = evidence.visual_hash
  || (gate.approval && gate.approval.content && gate.approval.content.visual_hash)
  || null;
const entry = {
  profile: approval.MASTER,
  operation: 'mux',
  out: entryOut,
  source_video: sourceVideoRel,
  source_video_sha1: sourceVideoSha1,
  frames_dir: frameCtx.frames_dir ? approval.projectRel(project, frameCtx.frames_dir) : null,
  frames_render_key: frames.render_key || null,
  frames_list_hash: frames.list_hash || null,
  visual_hash: visualHash,
  audio: audioMeta,
  encode: {
    video_codec: 'copy',
    audio_codec: 'aac',
    audio_bitrate: bitrate,
    audio_rate: 48000,
    audio_channels: 2,
    shortest: true
  },
  artifact: {
    sha1: tempSha1,
    bytes: tempBytes,
    width: tempProbe.width,
    height: tempProbe.height,
    duration_sec: Number(Number(tempProbe.duration_sec).toFixed(6))
  },
  created_at: new Date().toISOString()
};

// Paso 6: registrar .encodes.json + sidecar.
try {
  approval.recordEncode(project, entry);
} catch (recordError) {
  const messages = [];
  // Retirar la salida nueva antes de restaurar el respaldo.
  try {
    if (fs.existsSync(finalOut)) fs.unlinkSync(finalOut);
  } catch (cleanupError) {
    messages.push(`no se pudo retirar la salida nueva (${errorCode(cleanupError)})`);
  }
  if (hasBackup) {
    try {
      fs.renameSync(bakOut, finalOut);
      hasBackup = false;
      messages.push('master anterior restaurado desde el respaldo .bak');
    } catch (restoreError) {
      messages.push(`la restauración del master anterior FALLÓ (${errorCode(restoreError)}); el respaldo quedó en ${bakOut}`);
    }
  } else {
    messages.push('no había master anterior que restaurar');
  }
  try {
    restoreFileSnapshot(registryPath, registrySnapshot);
    messages.push('registro .encodes.json restaurado');
  } catch (registryRestoreError) {
    messages.push(`no se pudo restaurar .encodes.json (${errorCode(registryRestoreError)})`);
  }
  try {
    restoreFileSnapshot(sidecarPath, sidecarSnapshot);
    messages.push('sidecar restaurado');
  } catch (sidecarRestoreError) {
    messages.push(`no se pudo restaurar el sidecar (${errorCode(sidecarRestoreError)})`);
  }
  fail(`No se pudo registrar el mux: ${recordError.message}. ${messages.join('; ')}.`);
}

// Solo tras registrar con éxito se elimina el respaldo.
if (hasBackup) {
  try {
    fs.unlinkSync(bakOut);
    hasBackup = false;
  } catch (error) {
    console.warn(`AVISO: el registro se guardó pero no se pudo eliminar el respaldo ${bakOut}: ${errorCode(error)}`);
  }
}

console.log(`Listo: ${finalOut}`);
if (replace) {
  console.log('El master destino fue reemplazado con respaldo/verificación; registro .encodes.json actualizado (operation: "mux").');
} else if (finalRel !== canonicalRel) {
  console.warn(`AVISO: la salida (${finalRel}) no coincide con project.outputs.video (${canonicalRel}).`);
  console.warn('No es el master canónico; para reemplazarlo usá --replace o actualizá project.json → outputs.video.');
}
console.log(`Próximo paso (QC del MP4 final): node kit/qc.js --project ${approval.cliProjectPath(project)}${finalRel === canonicalRel ? '' : ` --video ${finalRel}`} --loudness`);
