#!/usr/bin/env node
/**
 * Crea un proyecto nuevo a partir de la escena starter.
 *
 * Uso:
 *   node kit/scaffold.js mi-video
 *   node kit/scaffold.js spot-16x9 --aspect 16x9 --duration 20 --title "Campaña"
 *   node kit/scaffold.js serie --width 1080 --height 1920 --fps 30 --duration 50
 */
const fs = require('fs');
const path = require('path');
const { KIT_ROOT, arg, flag } = require('./project');

const positional = process.argv.slice(2).filter((v, i, all) => !v.startsWith('--') && !all[i - 1]?.startsWith('--'));
const slug = positional[0];
if (!slug) {
  console.error('Uso: node kit/scaffold.js <slug> [--aspect 9x16|16x9] [--duration 10] [--title "..."]');
  process.exit(1);
}

const aspect = arg('aspect', '9x16');
const defaults = aspect === '16x9'
  ? { width: 1920, height: 1080 }
  : { width: 1080, height: 1920 };
const width = parseInt(arg('width', String(defaults.width)), 10);
const height = parseInt(arg('height', String(defaults.height)), 10);
const fps = parseInt(arg('fps', '30'), 10);
const duration = Number(arg('duration', '10'));
const title = arg('title', slug.replace(/[-_]+/g, ' '));
const accent = arg('accent', '#E11D2E');
const force = flag('force', false);

const projectsDir = path.join(KIT_ROOT, 'projects');
const target = path.join(projectsDir, slug);
if (fs.existsSync(target) && !force) {
  console.error(`Ya existe ${target}. Usá --force para sobrescribir la escena y el project.json.`);
  process.exit(1);
}

const dirs = [
  'scene',
  'assets/capturas',
  'assets/media',
  'assets/logos',
  'audio',
  'renders/frames',
  'renders/previews',
  'renders/entrega',
  'renders/qc'
];
for (const dir of dirs) fs.mkdirSync(path.join(target, dir), { recursive: true });

const template = path.join(KIT_ROOT, 'components', 'scene-starter');
fs.cpSync(template, path.join(target, 'scene'), { recursive: true });

const totalFrames = Math.round(duration * fps);
const config = {
  name: slug,
  title,
  width,
  height,
  fps,
  duration_sec: duration,
  total_frames: totalFrames,
  accent,
  scene: 'scene/index.html',
  timeline: null,
  content: {
    kicker: 'PIEZA / 01',
    subtitle: 'Bajada / contexto',
    lines: [
      'Primera línea de contenido',
      'Segunda línea de contenido',
      'Tercera línea de contenido'
    ],
    closeKicker: 'CIERRE',
    close: 'FIN',
    disclaimer: ''
  },
  approval_frames: [
    { name: 'inicio', frame: 0 },
    { name: 'medio', frame: Math.floor(totalFrames / 2) },
    { name: 'cierre', frame: totalFrames - 1 }
  ],
  paths: {
    frames: 'renders/frames',
    previews: 'renders/previews',
    delivery: 'renders/entrega',
    qc: 'renders/qc'
  },
  outputs: {
    video: `renders/entrega/${slug}.mp4`
  },
  audio: {
    mix: ''
  },
  tools: {}
};

fs.writeFileSync(path.join(target, 'project.json'), JSON.stringify(config, null, 2) + '\n');

fs.writeFileSync(path.join(target, 'assets', 'README.md'),
  '# Assets\n\n- `capturas/`: capturas o imágenes de origen.\n- `media/`: video, fotos, overlays.\n- `logos/`: marcas y SVG.\n\nNombres sin espacios y en minúsculas.\n');

fs.writeFileSync(path.join(target, 'audio', 'README.md'),
  '# Audio\n\nDejá la mezcla final en `audio/mix.wav` (48 kHz, 24 bit, estéreo) y apuntala en `project.json`:\n\n```json\n"audio": { "mix": "audio/mix.wav" }\n```\n\nSin audio, el encode genera video mudo.\n');

console.log(`Proyecto: ${path.relative(process.cwd(), target)}`);
console.log(`  ${width}x${height} @ ${fps} fps · ${duration}s (${totalFrames} frames)`);
console.log('\nSiguiente:');
console.log(`  1. Editá ${path.relative(process.cwd(), path.join(target, 'scene', 'index.html'))}`);
console.log(`  2. node kit/contact.js --project ${path.relative(process.cwd(), target)}`);
console.log(`  3. node kit/render.js --project ${path.relative(process.cwd(), target)}`);
console.log(`  4. node kit/encode.js --project ${path.relative(process.cwd(), target)}`);
console.log(`  5. node kit/qc.js --project ${path.relative(process.cwd(), target)}`);
