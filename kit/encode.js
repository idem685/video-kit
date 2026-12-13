#!/usr/bin/env node
/**
 * Encode de frames a MP4.
 *
 * Uso:
 *   node kit/encode.js --project projects/mi-video
 *   node kit/encode.js --project projects/mi-video --ext jpg
 *   node kit/encode.js --project projects/mi-video --out renders/entrega/otro.mp4
 *
 * Toma el audio de project.json (audio.mix) si existe. Si no, genera video mudo.
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { arg, loadProject, findFfmpeg } = require('./project');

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
const pattern = path.join(framesDir, `f_%05d.${ext}`);

if (!fs.existsSync(framesDir)) throw new Error(`No existe FramesDir: ${framesDir}`);
if (!fs.existsSync(path.join(framesDir, `f_00000.${ext}`))) {
  throw new Error(`No hay frames f_*.${ext} en ${framesDir}`);
}
if (audio && !fs.existsSync(audio)) throw new Error(`No existe el audio: ${audio}`);
fs.mkdirSync(path.dirname(out), { recursive: true });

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
const result = spawnSync(findFfmpeg(project), args, { stdio: 'inherit' });
if (result.status !== 0) {
  console.error('\nFFmpeg falló. Si el MP4 está abierto en un reproductor, cerralo o usá --out con otro nombre.');
  process.exit(result.status || 1);
}
console.log(`Listo: ${out}`);
