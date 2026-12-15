#!/usr/bin/env node
/**
 * Crea un proyecto nuevo a partir de la escena starter.
 *
 * Uso:
 *   node kit/scaffold.js mi-video
 *   node kit/scaffold.js spot-16x9 --aspect 16x9 --duration 20 --title "Campaña"
 *   node kit/scaffold.js serie --width 1080 --height 1920 --fps 30 --duration 50
 *   node kit/scaffold.js --project serie --brand lo-que-dicen
 */
const fs = require('fs');
const path = require('path');
const { KIT_ROOT, arg, flag } = require('./project');

const positional = process.argv.slice(2).filter((v, i, all) => !v.startsWith('--') && !all[i - 1]?.startsWith('--'));
const slug = arg('project', null) || positional[0];
if (!slug) {
  console.error('Uso: node kit/scaffold.js <slug> [--aspect 9x16|16x9] [--duration 10] [--title "..."] [--brand <nombre>]');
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
const brand = arg('brand', null);

const projectsDirArg = arg('out', 'projects');
const projectsDir = path.isAbsolute(projectsDirArg)
  ? path.resolve(projectsDirArg)
  : path.resolve(KIT_ROOT, projectsDirArg);
const target = path.join(projectsDir, slug);
if (fs.existsSync(target) && !force) {
  console.error(`Ya existe ${target}. Usá --force para sobrescribir la escena y el project.json.`);
  process.exit(1);
}

// Valida la marca antes de crear el proyecto: si no existe, no deja restos.
let brandDir = null;
if (brand) {
  if (!/^[a-z0-9][a-z0-9._-]*$/i.test(brand)) {
    console.error(`Nombre de marca inválido: "${brand}". Usá letras, números, punto, guion o guion bajo.`);
    process.exit(1);
  }
  const brandsRoot = path.join(KIT_ROOT, 'assets', 'brands');
  brandDir = path.join(brandsRoot, brand);
  if (!fs.existsSync(brandDir) || !fs.statSync(brandDir).isDirectory()) {
    const available = fs.existsSync(brandsRoot)
      ? fs.readdirSync(brandsRoot, { withFileTypes: true })
        .filter(entry => entry.isDirectory())
        .map(entry => entry.name)
        .sort()
      : [];
    console.error(`No existe la marca "${brand}" en assets/brands/.${available.length ? ` Marcas disponibles: ${available.join(', ')}.` : ''}`);
    process.exit(1);
  }
}

const dirs = [
  'scene',
  'candidates',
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

// Biblioteca de marca opcional: copia archivos reales (sin symlinks) desde
// assets/brands/<nombre>/, preservando la estructura esperada por el kit.
// La existencia/nombre de la marca ya se validó antes de crear el proyecto.
if (brandDir) {
  const brandCopyMap = [
    ['brand', path.join(target, 'assets', 'brand')],
    ['fonts', path.join(target, 'assets', 'fonts')],
    ['textures', path.join(target, 'assets', 'textures')],
    ['audio_base', path.join(target, 'audio', 'base')]
  ];
  let copied = 0;
  for (const [sourceName, destination] of brandCopyMap) {
    const source = path.join(brandDir, sourceName);
    if (!fs.existsSync(source) || !fs.statSync(source).isDirectory()) continue;
    fs.mkdirSync(destination, { recursive: true });
    fs.cpSync(source, destination, { recursive: true, force, dereference: true });
    copied++;
  }
  if (!copied) {
    console.error(`La marca "${brand}" no tiene carpetas de activos reconocidas (brand/, fonts/, textures/, audio_base/).`);
    process.exit(1);
  }
}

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
  // Elementos compartidos: se editan acá una vez y se reutilizan con data-el.
  elements: {
    main_title: { type: 'text', value: String(title).toUpperCase() }
  },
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
  // Selección automática de planos si hay timeline; fallback legacy de 3 sin timeline.
  approval_frames: 'auto',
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

fs.writeFileSync(path.join(target, 'PROJECT.md'),
  [
    `# PROJECT — ${title}`,
    '',
    '**Pieza / objetivo:** ...',
    '**Audiencia:** ...',
    `**Duración:** ${duration} s · **FPS:** ${fps} · **Formato:** ${width}×${height}`,
    `**Master:** \`renders/entrega/${slug}.mp4\``,
    '**Fuente editorial:** `production-brief.md` (si existe) / —',
    '',
    '## Concepto y guion',
    '',
    '- ...',
    '',
    '| TC | Frames | Escena |',
    '|---|---|---|',
    `| 00:00–${duration} s | 0–${totalFrames - 1} | Apertura / completar |`,
    '',
    '## Dirección de arte',
    '',
    '- Paleta:',
    '- Tipografía:',
    '- Recursos gráficos y tratamiento de imagen:',
    '- Referencias visuales:',
    '',
    '## Decisiones creativas',
    '',
    '### Aprobadas',
    '',
    '- ...',
    '',
    '### Pendientes',
    '',
    '- ...',
    '',
    '### Descartadas',
    '',
    '- ...',
    '',
    '### Cambios solicitados',
    '',
    '- ...',
    '',
    '## Intención de movimiento por plano',
    '',
    'La composición se aprueba en el contact sheet; el movimiento y el timing se implementan en el draft.',
    '',
    '| Plano | Intención de movimiento (desplazamientos, zooms, entradas/salidas, parallax, revelados, transiciones) |',
    '|---|---|',
    '| 01 | ... |',
    '',
    '## Elementos compartidos',
    '',
    '`project.json → elements`: textos e imágenes reutilizables (rutas de imagen relativas a la raíz del proyecto). En la escena se referencian con `data-el="id"`; en subtítulos, `{ "el": "id" }`.',
    '',
    '## Assets disponibles',
    '',
    '- `candidates/`: recursos candidatos en evaluación; no participan del render ni de `visual_hash`.',
    '- `assets/`: solo recursos definitivos/asignados. Todo archivo dentro de `assets/` participa de `visual_hash`: agregar, quitar o modificar un archivo invalida frames y aprobaciones.',
    '- Pasá un recurso de `candidates/` a `assets/` únicamente cuando esté aprobado/seleccionado.',
    '',
    '| Asset | Origen / licencia | Uso |',
    '|---|---|---|',
    '| — | — | — |',
    '',
    '## Audio',
    '',
    '- Procedimiento aplicado: completo (`docs/SOUND_WORKFLOW.md`) / simplificado solo locución provista (§11)',
    '- Controles ejecutados y resultados: ...',
    '- Controles que no aplican: ...',
    '',
    '| Muestra / mezcla | Fuente | Licencia / estado | Frame |',
    '|---|---|---|---|',
    '| — | — | — | — |',
    '',
    'El registro generado vive en `audio/SOUND_MANIFEST.md`; los datos en `audio/audio-manifest.json`.',
    '',
    '## Restricciones particulares',
    '',
    '- ...',
    '',
    '## Estado creativo y próximo paso',
    '',
    '- Etapa creativa actual: ...',
    '- Próximo paso previsto: ...',
    '',
    '## Estado técnico (no duplicar acá)',
    '',
    `- Aprobaciones vigentes: \`node kit/approve.js --project projects/${slug} --stage contact --check\` y \`--stage draft --check\`.`,
    '- Registros: `renders/.approval.json`, `renders/frames/**/.render_manifest.json`, `renders/entrega/.encodes.json`, `renders/qc/`.',
    '- Cómo reconstruir el estado: `docs/GUIA.md` §11.',
    '',
    '> Documento único del proyecto. No crear reportes separados por etapa ni duplicar estado técnico.',
    ''
  ].join('\n')
);

fs.writeFileSync(path.join(target, 'audio', 'audio-manifest.json'),
  JSON.stringify({ project: slug, fps, entries: [], mixes: [] }, null, 2) + '\n');

console.log(`Proyecto: ${path.relative(process.cwd(), target)}`);
console.log(`  ${width}x${height} @ ${fps} fps · ${duration}s (${totalFrames} frames)`);
if (brand) console.log(`  Marca: ${brand} → assets/brand, assets/fonts, assets/textures, audio/base`);
console.log('\nFlujo obligatorio (4 etapas, con aprobación humana entre medio):');
console.log(`  1. Editá ${path.relative(process.cwd(), path.join(target, 'scene', 'index.html'))} y PROJECT.md`);
console.log('     Textos/imágenes reutilizables: project.json → elements y data-el en la escena (ver docs/GUIA.md).');
console.log('     Candidatos en candidates/ (fuera de assets/); assets/ solo para definitivos/asignados.');
console.log('     (exploración libre: node kit/render.js --project ... --profile explore --from X --to Y --scale 0.25)');
console.log(`  2. Audio si aplica: leé docs/SOUND_WORKFLOW.md (flujo completo, o procedimiento simplificado §11 si solo hay locución provista)`);
console.log(`     Luego: node kit/audio.js --project ${path.relative(process.cwd(), target)} --strict   (o sin --strict en el procedimiento simplificado)`);
console.log(`  3. node kit/lint-scenes.js --project ${path.relative(process.cwd(), target)}`);
console.log(`  4. Contact sheet: node kit/contact.js --project ${path.relative(process.cwd(), target)}`);
console.log('     Etapa de composición: dirección de arte estática sobre la escena final, sin animaciones complejas.');
console.log('     Documentá la intención de movimiento por plano en PROJECT.md.');
console.log('     Mostralo al usuario y pedí aprobación explícita de la dirección visual. NO sigas sin ella.');
console.log(`     Con el OK: node kit/approve.js --project ${path.relative(process.cwd(), target)} --stage contact`);
console.log(`  5. Draft completo: node kit/render.js --project ${path.relative(process.cwd(), target)} --profile draft --format jpeg`);
console.log('     Etapa de movimiento: animaciones, transiciones y timing sobre las composiciones aprobadas.');
console.log(`     Encode de revisión: node kit/encode.js --project ${path.relative(process.cwd(), target)} --profile draft --ext jpg`);
console.log('     Mostralo al usuario y pedí aprobación explícita del resultado audiovisual. NO sigas sin ella.');
console.log(`     Con el OK: node kit/approve.js --project ${path.relative(process.cwd(), target)} --stage draft`);
console.log(`  6. Master: node kit/render.js --project ${path.relative(process.cwd(), target)} --profile master`);
console.log(`     node kit/encode.js --project ${path.relative(process.cwd(), target)} --profile master --ext png`);
console.log('     El master ya incluye el audio configurado en project.json → audio.mix.');
console.log(`  7. node kit/qc.js --project ${path.relative(process.cwd(), target)}   (QC rápido, < 1 s; --strict sólo para lotes)`);
console.log('     mux-audio.js es solo caso especial (master mudo o re-multiplexado); no es un paso obligatorio.');
console.log('  Determinismo: solo a pedido o ante sospecha, con --samples.');
