#!/usr/bin/env node
/**
 * Multiplexa un audio aprobado sobre un MP4 master existente sin re-renderizar.
 *
 * Uso:
 *   node kit/mux-audio.js --project projects/mi-video
 *   node kit/mux-audio.js --project projects/mi-video --audio audio/mixes/mix_B.wav
 *   node kit/mux-audio.js --project projects/mi-video --out renders/entrega/final.mp4
 *
 * El video se copia tal cual (-c:v copy). Solo se recodifica el audio a AAC 192k.
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { arg, loadProject, findFfmpeg } = require('./project');
const approval = require('./approval');

const project = loadProject();
const video = path.resolve(project.dir, arg('video', project.videoPath));
const configuredAudio = project.config.audio && project.config.audio.mix;
const audio = path.resolve(project.dir, arg('audio', configuredAudio || ''));
const bitrate = arg('bitrate', '192k');

if (!fs.existsSync(video)) throw new Error(`No existe el video master: ${video}`);
if (!configuredAudio && !arg('audio', null)) {
  throw new Error('Falta el audio. Pasá --audio o configurá project.json → audio.mix.');
}
if (!fs.existsSync(audio)) throw new Error(`No existe el audio: ${audio}`);

// Gate: el mux cambia el resultado audiovisual. Sólo se permite si el draft
// aprobado ya incluía exactamente esta mezcla. Si cambió el audio, hay que
// re-encodear el draft y pedir una nueva aprobación explícita.
const gate = approval.checkStage(project, approval.DRAFT, { audio: path.relative(project.dir, audio) });
if (!gate.ok) {
  console.error(`\nGATE DRAFT — mux bloqueado`);
  console.error(gate.message);
  process.exit(1);
}

const parsed = path.parse(video);
const defaultOut = path.join(parsed.dir, `${parsed.name}_audio${parsed.ext || '.mp4'}`);
const out = path.resolve(project.dir, arg('out', defaultOut));
if (out === video) {
  throw new Error('--out no puede ser igual al video de entrada. Usá otro nombre y luego reemplazalo.');
}
fs.mkdirSync(path.dirname(out), { recursive: true });

const args = [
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
  out
];

console.log(`Mux: ${path.relative(process.cwd(), video)} + ${path.relative(process.cwd(), audio)}`);
console.log(`  video: copy · audio: AAC ${bitrate} · 48 kHz`);
const result = spawnSync(findFfmpeg(project), args, { stdio: 'inherit' });
if (result.status !== 0) {
  console.error('\nFFmpeg falló. Si el MP4 está abierto en un reproductor, cerralo o usá --out con otro nombre.');
  process.exit(result.status || 1);
}
console.log(`Listo: ${out}`);
