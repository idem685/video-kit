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
  'audio/sources',
  'audio/candidates',
  'audio/selected',
  'audio/mixes',
  'audio/licenses',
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
    kicker: '',
    subtitle: '',
    lines: [
      'Primera línea de contenido',
      'Segunda línea de contenido',
      'Tercera línea de contenido'
    ],
    closeKicker: '',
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
  [
    '# Audio',
    '',
    'Flujo obligatorio: `docs/SOUND_WORKFLOW.md`.',
    '',
    '## Carpetas',
    '',
    '- `sources/`: muestras originales y librería base.',
    '- `candidates/`: descargas en evaluación.',
    '- `selected/`: recursos aprobados.',
    '- `mixes/`: 3-5 propuestas completas y mezcla final en WAV 48 kHz.',
    '- `licenses/`: respaldos de licencia.',
    '',
    '## Registro',
    '',
    'Todo archivo de `candidates/`, `selected/` y `mixes/` debe estar en `audio-manifest.json`.',
    'El flujo pide entre 8 y 25 muestras reales. Prohibido sintetizar la base con tonos o ruido.',
    'Después generá el manifiesto:',
    '',
    '```powershell',
    'node kit/audio.js --project projects/<slug>',
    '```',
    '',
    'Validación bloqueante:',
    '',
    '```powershell',
    'node kit/audio.js --project projects/<slug> --strict',
    '```',
    '',
    '## Mezcla final',
    '',
    'Apuntá la mezcla elegida en `project.json`:',
    '',
    '```json',
    '"audio": { "mix": "audio/mixes/mix_elegida.wav" }',
    '```',
    '',
    'Y multiplexala sobre el master ya renderizado, sin volver a renderizar:',
    '',
    '```powershell',
    'node kit/mux-audio.js --project projects/<slug>',
    '```',
    ''
  ].join('\n')
);

fs.writeFileSync(path.join(target, 'audio', 'audio-manifest.json'),
  JSON.stringify({ project: slug, fps, entries: [], mixes: [] }, null, 2) + '\n');

fs.writeFileSync(path.join(target, 'audio', 'SOUND_MANIFEST.md'),
  [
    '# SOUND MANIFEST',
    '',
    `**Proyecto:** ${title}`,
    `**FPS:** ${fps}`,
    '**Estado:** sin recursos registrados.',
    '',
    '> Generado desde `audio/audio-manifest.json` con `node kit/audio.js`. No editar a mano: cambiar el JSON y regenerar.',
    '',
    '## Muestras',
    '',
    '| # | Archivo | Nombre | Autor / Fuente | URL | Duración | Formato | SR / Canales | Licencia | Uso comercial | Frame | Escena | Justificación | Respaldo |',
    '|---|---|---|---|---|---|---|---|---|---|---|---|---|---|',
    '| — | — | — | — | — | — | — | — | — | — | — | — | — | — |',
    '',
    '## Mezclas completas',
    '',
    '| # | Archivo | Nombre | Duración | SR / Canales | LUFS | True peak | Nota |',
    '|---|---|---|---|---|---|---|---|',
    '| — | — | — | — | — | — | — | — |',
    '',
    '## Control',
    '',
    '- PENDIENTE: cargar entre 8 y 25 muestras reales y 3-5 mezclas completas.',
    '',
    '## Reglas',
    '',
    '- Usar muestras reales de Mixkit, Pixabay o Freesound CC0/CC-BY. Prohibido sintetizar la base con tonos, ruido o golpes artificiales.',
    '- Todo archivo de `candidates/`, `selected/` y `mixes/` debe estar registrado.',
    '- La licencia debe permitir uso comercial y estar respaldada en `audio/licenses/`.',
    '- Entregar 3-5 mezclas WAV 48 kHz estéreo, duración exacta, ≈ -14 LUFS, true peak ≤ -1.0 dBTP.',
    '- Los frames salen de `timeline.json` o `project.json`, nunca de segundos hardcodeados.',
    '- No se usan previews de baja calidad como audio final.',
    ''
  ].join('\n')
);

console.log(`Proyecto: ${path.relative(process.cwd(), target)}`);
console.log(`  ${width}x${height} @ ${fps} fps · ${duration}s (${totalFrames} frames)`);
console.log('\nSiguiente (flujo recomendado):');
console.log(`  1. Editá ${path.relative(process.cwd(), path.join(target, 'scene', 'index.html'))}`);
console.log(`  2. Audio si aplica: leé docs/SOUND_WORKFLOW.md, cargá 8-25 muestras en audio/audio-manifest.json`);
console.log(`     y generá 3-5 mezclas en audio/mixes/. Luego: node kit/audio.js --project ${path.relative(process.cwd(), target)} --strict`);
console.log(`  3. node kit/lint-scenes.js`);
console.log(`  4. node kit/contact.js --project ${path.relative(process.cwd(), target)}`);
console.log(`  5. Aprobación humana de la dirección visual.`);
console.log(`  6. Si hay que validar movimiento: node kit/render.js --project ${path.relative(process.cwd(), target)} --draft --format jpeg`);
console.log(`  7. Master: node kit/render.js --project ${path.relative(process.cwd(), target)} --format png`);
console.log(`  8. node kit/encode.js --project ${path.relative(process.cwd(), target)} --ext png`);
console.log(`  9. Audio final: node kit/mux-audio.js --project ${path.relative(process.cwd(), target)}`);
console.log(` 10. node kit/qc.js --project ${path.relative(process.cwd(), target)}`);
console.log('  Determinismo: solo a pedido o ante sospecha, con --samples.');
