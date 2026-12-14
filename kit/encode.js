#!/usr/bin/env node
/**
 * encode.js — encode de frames a MP4, con validación previa y gates de aprobación.
 *
 * Uso:
 *   node kit/encode.js --project projects/mi-video --profile draft
 *   node kit/encode.js --project projects/mi-video --profile master
 *   node kit/encode.js --project projects/mi-video --ext jpg
 *
 * Perfiles:
 *   draft  — MP4 de revisión (frames con scale < 1). Requiere aprobación
 *            vigente de contact (la necesaria para poder generar el draft que
 *            el usuario va a revisar). Su salida por defecto es
 *            renders/entrega/<slug>_draft_<w>x<h>.mp4 y nunca el master.
 *   master — MP4 final (frames nativos). Requiere aprobación vigente del draft.
 *   Sin --profile se infiere del manifiesto de frames; si es ambiguo se aborta.
 *
 * Validación previa (sin excepciones: mensajes claros y exit 1):
 *   - manifiesto presente y del formato actual (con render_key);
 *   - visual_hash y render_key coinciden con el proyecto actual;
 *   - formato del manifiesto == --ext;
 *   - frames 0..total_frames-1 registrados, presentes, con tamaño > 0 y
 *     dimensiones de cabecera acordes.
 *
 * Después de encodear escribe un registro del artefacto
 * (renders/entrega/.encodes.json + <salida>.encode.json) con identidad de
 * frames, mezcla, parámetros y sha1 del MP4: es lo que approve.js exige para
 * aprobar el draft y lo que encode master cruza antes de producir el final.
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { arg, loadProject, computeHashes, findFfmpeg, startRun } = require('./project');
const approval = require('./approval');
const {
  PIX_FMT,
  COLOR_SPACE,
  COLOR_PRIMARIES,
  COLOR_TRANSFER,
  AUDIO_CODEC,
  AUDIO_SAMPLE_RATE,
  AUDIO_CHANNELS
} = require('./output-profile');

const project = loadProject();
const ext = String(arg('ext', 'png')).toLowerCase().replace('jpeg', 'jpg');
const explicitProfile = arg('profile', null);
let framesDir = path.resolve(project.dir, arg('frames', project.outDir));

// Si no se indicó --frames: con --profile draft se usa el draft más reciente;
// con --profile master, siempre el directorio nativo; sin perfil explícito se
// prefiere el nativo y, si no tiene manifiesto, el draft más reciente.
if (!arg('frames', null)) {
  const nativeManifest = path.join(framesDir, '.render_manifest.json');
  const candidates = approval.draftCandidates(project)
    .map(dir => {
      const manifestPath = path.join(dir, '.render_manifest.json');
      let manifest = null;
      try { manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')); } catch {}
      return { dir, manifestPath, manifest };
    })
    .filter(item => item.manifest
      && fs.existsSync(item.manifestPath)
      && approval.inferManifestProfile(project, item.dir, item.manifest) === approval.DRAFT)
    .sort((a, b) => fs.statSync(b.manifestPath).mtimeMs - fs.statSync(a.manifestPath).mtimeMs);
  if (explicitProfile === approval.DRAFT && candidates.length) {
    framesDir = candidates[0].dir;
  } else if (!explicitProfile && !fs.existsSync(nativeManifest) && candidates.length) {
    framesDir = candidates[0].dir;
  }
}

let audio = arg('audio', null);

if (!audio && project.config.audio && project.config.audio.mix) {
  const candidate = path.resolve(project.dir, project.config.audio.mix);
  if (fs.existsSync(candidate)) audio = candidate;
}
if (audio) audio = path.resolve(project.dir, audio);

const crf = String(arg('crf', '18'));
const preset = arg('preset', 'medium');
const bitrate = arg('bitrate', '192k');
const manifestPath = path.join(framesDir, '.render_manifest.json');

const run = startRun(project, 'encode', {
  frames_total: project.frames,
  format: ext === 'jpg' ? 'jpeg' : 'png'
});

function fail(message) {
  run.finish('error', { exit_code: 1, error: message });
  console.error(`Encode abortado: ${message}`);
  process.exit(1);
}

function block(message, stage) {
  run.finish('blocked', { exit_code: 1, error: message });
  console.error(`\nGATE ${String(stage || 'APROBACIÓN').toUpperCase()} — encode bloqueado`);
  console.error(message);
  process.exit(1);
}

// --- Validación previa de frames (sin excepciones) --------------------------
if (!fs.existsSync(framesDir)) fail(`No existe FramesDir: ${framesDir}`);
if (!fs.existsSync(manifestPath)) {
  fail(`No existe el manifiesto ${path.relative(process.cwd(), manifestPath)}. Renderizá el proyecto antes de encodear.`);
}
let manifest;
try {
  manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
} catch {
  fail(`El manifiesto ${path.relative(process.cwd(), manifestPath)} no es JSON válido. Re-renderizá el proyecto.`);
}
if (!manifest.visual_hash || !manifest.render_key) {
  fail('El manifiesto es de una versión anterior del kit (sin visual_hash/render_key). Re-renderizá el proyecto para reconstruir la caché de forma validable.');
}
const manifestScale = Number(manifest.scale !== undefined ? manifest.scale : 1);
const manifestFormat = manifest.format || 'png';
const manifestQuality = manifest.quality === null || manifest.quality === undefined ? undefined : manifest.quality;
const hashes = computeHashes(project, {
  scale: manifestScale,
  format: manifestFormat,
  quality: manifestQuality
});

// --- Perfil y gates ---------------------------------------------------------
let profile;
try {
  profile = approval.resolveEncodeProfile(project, {
    explicit: arg('profile', null),
    manifest,
    framesDir
  });
} catch (error) {
  fail(error.message);
}

const encodeInfo = approval.encodeParams(project, { crf, preset, bitrate });
const currentAudio = approval.resolveAudio(project, audio ? path.relative(project.dir, audio) : null);
if (currentAudio && currentAudio.missing) {
  fail(`No existe el audio: ${currentAudio.rel}`);
}

run.set({
  visual_hash: hashes.visual_hash,
  config_hash: hashes.config_hash,
  render_key: hashes.render_key,
  scale: manifestScale,
  format: manifestFormat
});

const gate = approval.checkEncodeGate(project, profile, {
  audio: currentAudio ? currentAudio.rel : null
});
if (!gate.ok) block(gate.message, gate.blockedBy || gate.stage || profile);

if (manifest.visual_hash !== hashes.visual_hash) {
  fail('El contenido visual cambió desde el render (visual_hash no coincide). Re-renderizá antes de encodear.');
}
if (manifest.render_key !== hashes.render_key) {
  fail('El render_key no coincide: los frames fueron generados con otros parámetros de captura. Re-renderizá antes de encodear.');
}
const manifestExt = manifestFormat === 'jpeg' ? 'jpg' : 'png';
if (manifestExt !== ext) {
  fail(`El manifiesto es de frames .${manifestExt} y se pidió --ext ${ext}. Encodeá con --ext ${manifestExt} o re-renderizá en el perfil deseado.`);
}
if (!fs.existsSync(path.join(framesDir, `f_00000.${ext}`))) {
  fail(`No hay frames f_*.${ext} en ${framesDir}`);
}
const recorded = new Set(Array.isArray(manifest.frames) ? manifest.frames : []);
const expectedW = manifest.output_width || Math.round(project.width * manifestScale);
const expectedH = manifest.output_height || Math.round(project.height * manifestScale);

// Lee las dimensiones desde la cabecera (PNG IHDR / JPEG SOF) sin decodificar.
function imageSize(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const head = Buffer.alloc(65536);
    const read = fs.readSync(fd, head, 0, head.length, 0);
    const buf = head.subarray(0, read);
    if (buf.length >= 24 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
      return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
    }
    if (buf.length >= 4 && buf[0] === 0xff && buf[1] === 0xd8) {
      let i = 2;
      while (i + 9 < buf.length) {
        if (buf[i] !== 0xff) { i++; continue; }
        const marker = buf[i + 1];
        if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { i += 2; continue; }
        const len = buf.readUInt16BE(i + 2);
        if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
          return { width: buf.readUInt16BE(i + 7), height: buf.readUInt16BE(i + 5) };
        }
        i += 2 + len;
      }
    }
  } finally {
    fs.closeSync(fd);
  }
  return null;
}

for (let n = 0; n < project.frames; n++) {
  const name = `f_${String(n).padStart(5, '0')}.${ext}`;
  const file = path.join(framesDir, name);
  if (!recorded.has(name)) fail(`El frame ${name} no está registrado en el manifiesto del render actual. Re-renderizá el rango faltante.`);
  if (!fs.existsSync(file)) fail(`Falta el frame requerido ${name} en ${framesDir}.`);
  let size;
  try { size = fs.statSync(file).size; } catch { fail(`No pude inspeccionar ${name}.`); }
  if (!size) fail(`El frame ${name} tiene tamaño 0 (archivo incompleto). Re-renderizá el rango.`);
  const dims = imageSize(file);
  if (!dims) fail(`No pude leer las dimensiones de ${name}: formato no reconocido.`);
  if (dims.width !== expectedW || dims.height !== expectedH) {
    fail(`El frame ${name} mide ${dims.width}x${dims.height} y se esperaban ${expectedW}x${expectedH}. Hay frames de perfiles distintos mezclados: re-renderizá.`);
  }
}
run.set({ frames_cached: project.frames });
if (audio && !fs.existsSync(audio)) fail(`No existe el audio: ${audio}`);

// --- Salida ----------------------------------------------------------------
const slug = project.config.name || 'video';
const draftDefaultOut = path.join(project.deliveryDir, `${slug}_draft_${expectedW}x${expectedH}.mp4`);
const defaultOut = profile === approval.MASTER ? project.videoPath : draftDefaultOut;
const out = path.resolve(project.dir, arg('out', defaultOut));
if (profile === approval.DRAFT && out === path.resolve(project.videoPath)) {
  fail(`El encode de draft no puede escribir el master final (${project.config.outputs && project.config.outputs.video}). Usá --out distinto.`);
}
fs.mkdirSync(path.dirname(out), { recursive: true });

// --- Encode -----------------------------------------------------------------
const pattern = path.join(framesDir, `f_%05d.${ext}`);
const args = [
  '-hide_banner', '-loglevel', 'error', '-y',
  '-framerate', String(project.fps), '-i', pattern
];
if (audio) args.push('-i', audio);
args.push(
  '-c:v', 'libx264', '-preset', preset, '-crf', crf,
  '-pix_fmt', PIX_FMT,
  '-colorspace', COLOR_SPACE, '-color_primaries', COLOR_PRIMARIES, '-color_trc', COLOR_TRANSFER,
  '-movflags', '+faststart'
);
if (audio) args.push('-c:a', AUDIO_CODEC, '-b:a', bitrate, '-ar', String(AUDIO_SAMPLE_RATE), '-ac', String(AUDIO_CHANNELS), '-shortest');
args.push(out);

console.log(`Encode ${profile}: ${path.relative(process.cwd(), framesDir)} -> ${path.relative(process.cwd(), out)}`);
const t0 = performance.now();
const result = spawnSync(findFfmpeg(project), args, { stdio: 'inherit' });
const elapsedSec = (performance.now() - t0) / 1000;
const encodeFps = elapsedSec > 0 ? Math.round((project.frames / elapsedSec) * 100) / 100 : null;
if (result.status !== 0) {
  run.finish('error', { encode_fps: encodeFps, exit_code: 1, error: `FFmpeg terminó con código ${result.status}` });
  console.error('\nFFmpeg falló. Si el MP4 está abierto en un reproductor, cerralo o usá --out con otro nombre.');
  process.exit(result.status || 1);
}

// --- Registro del artefacto (identidad de lo que se va a revisar) ----------
const framesInfo = approval.framesIdentity(project, manifest, framesDir);
const artifactInfo = approval.sha1File(out);
const entry = {
  profile,
  out: approval.projectRel(project, out),
  frames_dir: approval.projectRel(project, framesDir),
  frames_render_key: manifest.render_key,
  frames_list_hash: framesInfo.list_hash,
  visual_hash: manifest.visual_hash,
  audio: currentAudio
    ? { rel: currentAudio.rel, sha1: currentAudio.sha1, bytes: currentAudio.bytes }
    : null,
  encode: encodeInfo,
  artifact: {
    sha1: artifactInfo,
    bytes: fs.statSync(out).size,
    width: expectedW,
    height: expectedH,
    duration_sec: Number(project.duration)
  },
  created_at: new Date().toISOString()
};
approval.recordEncode(project, entry);

run.set({ frames_rendered: project.frames });
run.finish('ok', { encode_fps: encodeFps });
console.log(`Listo: ${out}`);
if (profile === approval.DRAFT) {
  console.log('\nMostrá este draft al usuario (con su QC) y pedile aprobación explícita del resultado audiovisual.');
  console.log(`Después: node kit/approve.js --project ${approval.cliProjectPath(project)} --stage draft`);
} else {
  console.log(`QC rápido: node kit/qc.js --project ${approval.cliProjectPath(project)}`);
}
