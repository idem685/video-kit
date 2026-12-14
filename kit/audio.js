#!/usr/bin/env node
/**
 * Genera SOUND_MANIFEST.md desde audio/audio-manifest.json.
 * Opcionalmente genera el data del soundboard con --soundboard.
 *
 * Uso:
 *   node kit/audio.js --project projects/mi-video
 *   node kit/audio.js --project projects/mi-video --strict
 *   node kit/audio.js --project projects/mi-video --soundboard
 *
 * --strict falla (exit 1) si hay archivos sin registrar, licencias incompletas,
 * muestras fuera del rango 8-25, mezclas fuera del rango 3-5, duración incorrecta,
 * loudness fuera de -15..-13 LUFS o true peak > -1.0 dBTP.
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { arg, flag, loadProject, findFfprobe, findFfmpeg } = require('./project');

const project = loadProject();
const audioDir = path.join(project.dir, 'audio');
const strict = flag('strict', false);
const withSoundboard = flag('soundboard', false);
const warnings = [];

const dataCandidates = ['audio-manifest.json', 'soundboard.json'];
const dataName = dataCandidates.find(name => fs.existsSync(path.join(audioDir, name)));
if (!dataName) {
  console.error(`Falta audio/audio-manifest.json. Creá el archivo con { "entries": [], "mixes": [] }.`);
  process.exit(1);
}
const dataPath = path.join(audioDir, dataName);

const raw = JSON.parse(fs.readFileSync(dataPath, 'utf8').replace(/^\uFEFF/, ''));
const entries = Array.isArray(raw.entries) ? raw.entries : [];
const mixes = Array.isArray(raw.mixes) ? raw.mixes : [];

if (raw.project && raw.project !== project.config.name) {
  warnings.push(`${dataName}: project "${raw.project}" no coincide con "${project.config.name}"`);
}
if (raw.fps && Number(raw.fps) !== project.fps) {
  warnings.push(`${dataName}: fps ${raw.fps} no coincide con ${project.fps}`);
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

function measureLoudness(file) {
  const full = path.join(audioDir, normalize(file));
  if (!fs.existsSync(full)) return { lufs: null, truePeakDbfs: null };
  const result = spawnSync(findFfmpeg(project), [
    '-hide_banner', '-i', full,
    '-af', 'ebur128=peak=true',
    '-f', 'null', process.platform === 'win32' ? 'NUL' : '/dev/null'
  ], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const text = `${result.stdout || ''}\n${result.stderr || ''}`;
  const integrated = [...text.matchAll(/I:\s*(-?[\d.,]+|-inf)\s*LUFS/gi)].pop();
  const peak = [...text.matchAll(/Peak:\s*(-?[\d.,]+|-inf)\s*dBFS/gi)].pop();
  const parse = value => (value && !/inf/i.test(value)) ? Number(value.replace(',', '.')) : null;
  return {
    lufs: integrated ? parse(integrated[1]) : null,
    truePeakDbfs: peak ? parse(peak[1]) : null
  };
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
  if (!entryFiles.has(file)) warnings.push(`archivo sin registrar en ${dataName}: ${file}`);
}
for (const file of scan('mixes')) {
  if (!mixFiles.has(file)) warnings.push(`mezcla sin registrar en ${dataName}: ${file}`);
}

if (entries.length < 8 || entries.length > 25) {
  warnings.push(`hay ${entries.length} muestra(s); el flujo pide entre 8 y 25 muestras clave`);
}

const enrichedEntries = entries.map((item, index) => {
  const label = `muestra ${index + 1} (${item.name || item.file || 'sin nombre'})`;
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
  if (info && file.startsWith('selected/') && info.sampleRate !== 48000) {
    warnings.push(`${label}: sample rate ${info.sampleRate || '?'} (selected debe ser 48000)`);
  }
  return {
    ...item,
    file,
    duration: info && info.duration,
    format: info && info.format,
    sampleRate: info && info.sampleRate,
    channels: info && info.channels,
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
  const levels = measureLoudness(file);
  if (!info) warnings.push(`${label}: no se pudo leer el audio`);
  else {
    if (info.sampleRate !== 48000) warnings.push(`${label}: sample rate ${info.sampleRate || '?'} (se espera 48000)`);
    if (!/wav/i.test(info.format)) warnings.push(`${label}: formato ${info.format} (se espera WAV)`);
    if (info.channels !== 2) warnings.push(`${label}: ${info.channels || '?'} canal(es) (se espera estéreo)`);
    if (info.duration && Math.abs(info.duration - project.duration) > 0.05) {
      warnings.push(`${label}: dura ${info.duration.toFixed(3)} s (se espera ${project.duration.toFixed(3)} s)`);
    }
  }
  if (levels.lufs === null) warnings.push(`${label}: no se pudo medir loudness`);
  else if (levels.lufs < -15 || levels.lufs > -13) warnings.push(`${label}: ${levels.lufs} LUFS (objetivo ≈ -14)`);
  if (levels.truePeakDbfs === null) warnings.push(`${label}: no se pudo medir true peak`);
  else if (levels.truePeakDbfs > -1.0) warnings.push(`${label}: true peak ${levels.truePeakDbfs} dBTP (máximo -1.0)`);
  return {
    ...item,
    file,
    duration: info && info.duration,
    format: info && info.format,
    sampleRate: info && info.sampleRate,
    channels: info && info.channels,
    lufs: levels.lufs,
    truePeakDbfs: levels.truePeakDbfs
  };
});

if (mixes.length < 3 || mixes.length > 5) {
  warnings.push(`hay ${mixes.length} mezcla(s); el flujo pide entre 3 y 5 propuestas completas`);
}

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
manifest.push(`**Fuente:** \`audio/${dataName}\``);
manifest.push(`**Generado:** ${new Date().toISOString().slice(0, 10)}`);
manifest.push('');
manifest.push(`> Generado desde \`audio/${dataName}\` con \`node kit/audio.js\`. No editar a mano: cambiar el JSON y regenerar.`);
manifest.push('');
manifest.push('## Muestras');
manifest.push('');
manifest.push('| # | Archivo | Nombre | Autor / Fuente | URL | Duración | Formato | SR / Canales | Licencia | Uso comercial | Frame | Escena | Justificación | Respaldo |');
manifest.push('|---|---|---|---|---|---|---|---|---|---|---|---|---|---|');
enrichedEntries.forEach((item, index) => {
  manifest.push(`| ${index + 1} | ${cell(item.file)} | ${cell(item.name)} | ${cell(item.source)}${item.author ? ` / ${cell(item.author)}` : ''} | ${cell(item.url)} | ${cell(seconds(item.duration))} | ${cell(item.format)} | ${cell(item.sampleRate)} / ${cell(item.channels)} | ${cell(item.license)} | ${item.commercial === true ? 'Sí' : 'No'} | ${cell(item.frame)} | ${cell(item.scene)} | ${cell(item.note)} | ${cell(item.license_file)} |`);
});
if (!enrichedEntries.length) manifest.push('| — | — | — | — | — | — | — | — | — | — | — | — | — | — |');
manifest.push('');
manifest.push('## Mezclas completas');
manifest.push('');
manifest.push('| # | Archivo | Nombre | Duración | SR / Canales | LUFS | True peak | Nota |');
manifest.push('|---|---|---|---|---|---|---|---|');
enrichedMixes.forEach((item, index) => {
  manifest.push(`| ${index + 1} | ${cell(item.file)} | ${cell(item.name)} | ${cell(seconds(item.duration))} | ${cell(item.sampleRate)} / ${cell(item.channels)} | ${cell(item.lufs)} | ${cell(item.truePeakDbfs)} dBTP | ${cell(item.note)} |`);
});
if (!enrichedMixes.length) manifest.push('| — | — | — | — | — | — | — | — |');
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
manifest.push('- Usar muestras reales de Mixkit, Pixabay o Freesound CC0/CC-BY. Prohibido sintetizar la base con tonos, ruido o golpes artificiales.');
manifest.push('- Seleccionar entre 8 y 25 muestras clave; evitar descargas masivas.');
manifest.push('- Todo archivo de `candidates/`, `selected/` y `mixes/` debe estar registrado.');
manifest.push('- La licencia debe permitir uso comercial y estar respaldada en `audio/licenses/`.');
manifest.push('- Entregar 3-5 mezclas WAV 48 kHz estéreo, duración exacta, ≈ -14 LUFS, true peak ≤ -1.0 dBTP.');
manifest.push('- Los frames salen de `timeline.json` o `project.json`, nunca de segundos hardcodeados.');
manifest.push('- No se usan previews de baja calidad como audio final.');

fs.mkdirSync(audioDir, { recursive: true });
fs.writeFileSync(path.join(audioDir, 'SOUND_MANIFEST.md'), manifest.join('\n') + '\n', 'utf8');

if (withSoundboard) {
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
}

console.log(`Audio — ${project.config.name}`);
console.log(`  ${enrichedEntries.length} muestra(s) · ${enrichedMixes.length} mezcla(s)`);
if (warnings.length) {
  console.log(`\n  ${warnings.length} pendiente(s):`);
  for (const warning of warnings) console.log(`   - ${warning}`);
} else {
  console.log('  Sin pendientes.');
}
console.log(`\n  ${path.relative(process.cwd(), path.join(audioDir, 'SOUND_MANIFEST.md'))}`);
if (withSoundboard) {
  console.log(`  ${path.relative(process.cwd(), path.join(audioDir, 'soundboard-data.js'))}`);
}

if (strict && warnings.length) process.exit(1);
