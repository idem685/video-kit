#!/usr/bin/env node
/**
 * Genera SOUND_MANIFEST.md y audio/soundboard-data.js desde audio/soundboard.json.
 *
 * Uso:
 *   node kit/audio.js --project projects/mi-video
 *   node kit/audio.js --project projects/mi-video --strict
 *
 * --strict falla (exit 1) si hay archivos sin registrar, licencias incompletas,
 * mezclas que no son WAV 48 kHz o menos de 2 propuestas completas.
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { arg, flag, loadProject, findFfprobe } = require('./project');

const project = loadProject();
const audioDir = path.join(project.dir, 'audio');
const dataPath = path.join(audioDir, 'soundboard.json');
const strict = flag('strict', false);
const warnings = [];

if (!fs.existsSync(dataPath)) {
  console.error(`Falta ${path.relative(project.dir, dataPath)}. Creá el archivo con { "entries": [], "mixes": [] }.`);
  process.exit(1);
}

const raw = JSON.parse(fs.readFileSync(dataPath, 'utf8').replace(/^\uFEFF/, ''));
const entries = Array.isArray(raw.entries) ? raw.entries : [];
const mixes = Array.isArray(raw.mixes) ? raw.mixes : [];

if (raw.project && raw.project !== project.config.name) {
  warnings.push(`soundboard.json: project "${raw.project}" no coincide con "${project.config.name}"`);
}
if (raw.fps && Number(raw.fps) !== project.fps) {
  warnings.push(`soundboard.json: fps ${raw.fps} no coincide con ${project.fps}`);
}

function normalize(file) {
  return String(file || '').replace(/^\.\//, '').replace(/^audio[\\/]/, '').replace(/\\/g, '/');
}

function probe(file) {
  const full = path.join(audioDir, normalize(file));
  if (!fs.existsSync(full)) return null;
  const result = spawnSync(findFfprobe(project), [
    '-v', 'error',
    '-show_entries', 'format=duration,format_name',
    '-show_entries', 'stream=codec_name,sample_rate,channels',
    '-of', 'json', full
  ], { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
  if (result.status !== 0) return null;
  try {
    const info = JSON.parse(result.stdout);
    const stream = (info.streams || []).find(s => s.sample_rate) || {};
    return {
      duration: Number(info.format && info.format.duration) || null,
      format: (info.format && info.format.format_name) || stream.codec_name || '',
      sampleRate: Number(stream.sample_rate) || null,
      channels: Number(stream.channels) || null
    };
  } catch {
    return null;
  }
}

function seconds(value) {
  if (!value) return '—';
  return `${Number(value).toFixed(2)} s`;
}

function requireField(item, field, label) {
  const value = item[field];
  if (value === undefined || value === null || value === '' || value === false) {
    warnings.push(`${label}: falta "${field}"`);
    return false;
  }
  return true;
}

function registeredSet(items) {
  return new Set(items.map(item => normalize(item.file)));
}

function scan(folder) {
  const dir = path.join(audioDir, folder);
  if (!fs.existsSync(dir)) return [];
  const files = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    if (!/\.(wav|mp3|ogg|m4a|aiff?|flac)$/i.test(entry.name)) continue;
    files.push(`${folder}/${entry.name}`);
  }
  return files;
}

const entryFiles = registeredSet(entries);
const mixFiles = registeredSet(mixes);

for (const file of [...scan('candidates'), ...scan('selected')]) {
  if (!entryFiles.has(file)) warnings.push(`archivo sin registrar en soundboard.json: ${file}`);
}
for (const file of scan('mixes')) {
  if (!mixFiles.has(file)) warnings.push(`mezcla sin registrar en soundboard.json: ${file}`);
}

const enrichedEntries = entries.map((item, index) => {
  const label = `efecto ${index + 1} (${item.name || item.file || 'sin nombre'})`;
  requireField(item, 'file', label);
  requireField(item, 'name', label);
  requireField(item, 'source', label);
  requireField(item, 'url', label);
  requireField(item, 'license', label);
  requireField(item, 'license_file', label);
  requireField(item, 'scene', label);
  requireField(item, 'note', label);
  if (item.commercial !== true) warnings.push(`${label}: uso comercial no habilitado`);
  if (typeof item.frame !== 'number' || item.frame < 0) warnings.push(`${label}: falta frame válido`);
  if (typeof item.frame === 'number' && item.frame >= project.frames) warnings.push(`${label}: frame ${item.frame} fuera de la timeline (${project.frames} frames)`);
  const file = normalize(item.file);
  const full = path.join(audioDir, file);
  if (!fs.existsSync(full)) warnings.push(`${label}: no existe el archivo ${file}`);
  if (item.license_file) {
    const licensePath = path.join(audioDir, normalize(item.license_file));
    if (!fs.existsSync(licensePath)) warnings.push(`${label}: no existe el respaldo ${item.license_file}`);
  }
  const info = probe(file);
  return {
    ...item,
    file,
    duration: info && info.duration,
    format: info && info.format,
    sampleRate: info && info.sampleRate,
    seconds: typeof item.frame === 'number' ? Number((item.frame / project.fps).toFixed(3)) : null
  };
});

const enrichedMixes = mixes.map((item, index) => {
  const label = `mezcla ${index + 1} (${item.name || item.file || 'sin nombre'})`;
  requireField(item, 'file', label);
  requireField(item, 'name', label);
  const file = normalize(item.file);
  const full = path.join(audioDir, file);
  if (!fs.existsSync(full)) warnings.push(`${label}: no existe el archivo ${file}`);
  const info = probe(file);
  if (!info) warnings.push(`${label}: no se pudo leer el audio`);
  else {
    if (info.sampleRate !== 48000) warnings.push(`${label}: sample rate ${info.sampleRate || '?'} (se espera 48000)`);
    if (!/wav/i.test(info.format)) warnings.push(`${label}: formato ${info.format} (se espera WAV)`);
  }
  return {
    ...item,
    file,
    duration: info && info.duration,
    format: info && info.format,
    sampleRate: info && info.sampleRate
  };
});

if (mixes.length < 2) warnings.push(`hay ${mixes.length} mezcla(s); el flujo pide 2 o 3 propuestas completas`);

function cell(value) {
  return String(value === undefined || value === null || value === '' ? '—' : value)
    .replace(/\|/g, '\\|')
    .replace(/\r?\n/g, ' ');
}

const manifest = [];
manifest.push('# SOUND MANIFEST');
manifest.push('');
manifest.push(`**Proyecto:** ${project.config.title || project.config.name}`);
manifest.push(`**FPS:** ${project.fps}`);
manifest.push(`**Generado:** ${new Date().toISOString().slice(0, 10)}`);
manifest.push('');
manifest.push('> Generado desde `audio/soundboard.json` con `node kit/audio.js`. No editar a mano: cambiar el JSON y regenerar.');
manifest.push('');
manifest.push('## Efectos y recursos');
manifest.push('');
manifest.push('| # | Archivo | Nombre | Autor / Fuente | URL | Duración | Formato | Licencia | Uso comercial | Frame | Escena | Justificación | Respaldo |');
manifest.push('|---|---|---|---|---|---|---|---|---|---|---|---|---|');
enrichedEntries.forEach((item, index) => {
  manifest.push(`| ${index + 1} | ${cell(item.file)} | ${cell(item.name)} | ${cell(item.source)}${item.author ? ` / ${cell(item.author)}` : ''} | ${cell(item.url)} | ${cell(seconds(item.duration))} | ${cell(item.format)} | ${cell(item.license)} | ${item.commercial === true ? 'Sí' : 'No'} | ${cell(item.frame)} | ${cell(item.scene)} | ${cell(item.note)} | ${cell(item.license_file)} |`);
});
if (!enrichedEntries.length) manifest.push('| — | — | — | — | — | — | — | — | — | — | — | — | — |');
manifest.push('');
manifest.push('## Mezclas completas');
manifest.push('');
manifest.push('| # | Archivo | Nombre | Duración | Formato | Sample rate | Nota |');
manifest.push('|---|---|---|---|---|---|---|');
enrichedMixes.forEach((item, index) => {
  manifest.push(`| ${index + 1} | ${cell(item.file)} | ${cell(item.name)} | ${cell(seconds(item.duration))} | ${cell(item.format)} | ${cell(item.sampleRate)} Hz | ${cell(item.note)} |`);
});
if (!enrichedMixes.length) manifest.push('| — | — | — | — | — | — | — |');
manifest.push('');
manifest.push('## Control');
manifest.push('');
if (warnings.length) {
  for (const warning of warnings) manifest.push(`- PENDIENTE: ${warning}`);
} else {
  manifest.push('- Sin pendientes.');
}
manifest.push('');
manifest.push('## Reglas');
manifest.push('');
manifest.push('- Todo archivo de `candidates/`, `selected/` y `mixes/` debe estar registrado.');
manifest.push('- La licencia debe permitir uso comercial y estar respaldada en `audio/licenses/`.');
manifest.push('- Los frames salen de `timeline.json` o `project.json`, nunca de segundos hardcodeados.');
manifest.push('- No se usan previews de baja calidad como audio final.');

fs.mkdirSync(audioDir, { recursive: true });
fs.writeFileSync(path.join(audioDir, 'SOUND_MANIFEST.md'), manifest.join('\n') + '\n', 'utf8');

const soundboardData = {
  project: project.config.name,
  title: project.config.title || project.config.name,
  fps: project.fps,
  generatedAt: new Date().toISOString(),
  entries: enrichedEntries,
  mixes: enrichedMixes,
  warnings
};
fs.writeFileSync(
  path.join(audioDir, 'soundboard-data.js'),
  `window.SOUNDBOARD_DATA = ${JSON.stringify(soundboardData, null, 2).replace(/</g, '\\u003c')};\n`,
  'utf8'
);

console.log(`Audio — ${project.config.name}`);
console.log(`  ${enrichedEntries.length} efecto(s) · ${enrichedMixes.length} mezcla(s)`);
if (warnings.length) {
  console.log(`\n  ${warnings.length} pendiente(s):`);
  for (const warning of warnings) console.log(`   - ${warning}`);
} else {
  console.log('  Sin pendientes.');
}
console.log(`\n  ${path.relative(process.cwd(), path.join(audioDir, 'SOUND_MANIFEST.md'))}`);
console.log(`  ${path.relative(process.cwd(), path.join(audioDir, 'soundboard-data.js'))}`);

if (strict && warnings.length) process.exit(1);
