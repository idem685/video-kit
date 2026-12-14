#!/usr/bin/env node
/**
 * Encode de frames a MP4, con validación previa obligatoria (O4).
 *
 * Uso:
 *   node kit/encode.js --project projects/mi-video
 *   node kit/encode.js --project projects/mi-video --ext jpg
 *   node kit/encode.js --project projects/mi-video --out renders/entrega/otro.mp4
 *
 * Antes de invocar FFmpeg se verifica, contra el manifiesto del directorio
 * de frames:
 *   - que el manifiesto exista y sea del formato actual (con render_key);
 *   - que visual_hash y render_key coincidan con el proyecto actual
 *     recalculados para el perfil del manifiesto (scale/formato/calidad);
 *   - que el formato del manifiesto corresponda al --ext solicitado;
 *   - que estén presentes los frames 0..total_frames-1, registrados en el
 *     manifiesto, con tamaño > 0 y dimensiones de cabecera acordes.
 * Cualquier discrepancia aborta con exit 1 sin invocar FFmpeg: nunca se
 * encodean frames mezclados, incompletos o de una versión anterior.
 *
 * Toma el audio de project.json (audio.mix) si existe. Si no, genera video mudo.
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { arg, loadProject, computeHashes, findFfmpeg, startRun } = require('./project');

const project = loadProject();
const ext = String(arg('ext', 'png')).toLowerCase().replace('jpeg', 'jpg');
const framesDir = path.resolve(project.dir, arg('frames', project.outDir));
let audio = arg('audio', null);

if (!audio && project.config.audio && project.config.audio.mix) {
  const candidate = path.resolve(project.dir, project.config.audio.mix);
  if (fs.existsSync(candidate)) audio = candidate;
}
if (audio) audio = path.resolve(project.dir, audio);

const out = path.resolve(project.dir, arg('out', project.videoPath));
const crf = String(arg('crf', '18'));
const preset = arg('preset', 'medium');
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

// --- Validación previa (sin excepciones: mensajes claros y exit 1) ---------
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
const hashes = computeHashes(project, {
  scale: manifestScale,
  format: manifestFormat,
  quality: manifest.quality === null || manifest.quality === undefined ? undefined : manifest.quality
});
run.set({
  visual_hash: hashes.visual_hash,
  config_hash: hashes.config_hash,
  render_key: hashes.render_key,
  scale: manifestScale,
  format: manifestFormat
});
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
  '-pix_fmt', 'yuv420p',
  '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709',
  '-movflags', '+faststart'
);
if (audio) args.push('-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-ac', '2', '-shortest');
args.push(out);

console.log(`Encode: ${path.relative(process.cwd(), framesDir)} -> ${path.relative(process.cwd(), out)}`);
const t0 = performance.now();
const result = spawnSync(findFfmpeg(project), args, { stdio: 'inherit' });
const elapsedSec = (performance.now() - t0) / 1000;
const encodeFps = elapsedSec > 0 ? Math.round((project.frames / elapsedSec) * 100) / 100 : null;
if (result.status !== 0) {
  run.finish('error', { encode_fps: encodeFps, exit_code: 1, error: `FFmpeg terminó con código ${result.status}` });
  console.error('\nFFmpeg falló. Si el MP4 está abierto en un reproductor, cerralo o usá --out con otro nombre.');
  process.exit(result.status || 1);
}
run.set({ frames_rendered: project.frames });
run.finish('ok', { encode_fps: encodeFps });
console.log(`Listo: ${out}`);
