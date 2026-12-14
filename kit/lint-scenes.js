#!/usr/bin/env node
/**
 * Lint editorial de escenas.
 *
 * Bloquea metadatos de producción en pantalla, micro-textos y etiquetas de relleno.
 * Uso:
 *   node kit/lint-scenes.js                        escaneo global (components + projects)
 *   node kit/lint-scenes.js --project <slug>       un solo proyecto (slug o ruta)
 */
const fs = require('fs');
const path = require('path');
const { KIT_ROOT, arg } = require('./project');
const { validateElements, resolveTimeline, NON_TEXT_TAGS } = require('./elements');

function resolveProjectDir(value) {
  const candidates = [
    path.resolve(value),
    path.join(KIT_ROOT, 'projects', value),
    path.join(KIT_ROOT, value)
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(path.join(candidate, 'project.json'))) return candidate;
  }
  return null;
}

const projectArg = arg('project', null);
const singleProjectDir = projectArg ? resolveProjectDir(projectArg) : null;
if (projectArg && !singleProjectDir) {
  console.error(`No encontré el proyecto "${projectArg}" (sin project.json).`);
  process.exit(1);
}

const roots = singleProjectDir
  ? [singleProjectDir]
  : [
      path.join(KIT_ROOT, 'components'),
      path.join(KIT_ROOT, 'projects')
    ];
const TEXT_RULES = [
  { re: /\b\d{1,2}:\d{2}:\d{2}[:;]\d{2}\b/, label: 'timecode de producción' },
  { re: /\b(?:1080|1920|1280|720|3840|2160)\s*[x×]\s*\d{3,4}\b/i, label: 'resolución en pantalla' },
  { re: /\b\d{1,3}\s*fps\b/i, label: 'frame rate en pantalla' },
  { re: /\b(?:9:16|16:9|4:5|1:1)\b/, label: 'aspect ratio en pantalla' },
  { re: /\bSCENE[_-]?\w+|\bE\d{2}[_-]P\d{2}\b/i, label: 'código interno de escena' },
  { re: /\bWIP\b|\bTEASER\b/i, label: 'etiqueta de producción' },
  { re: /\b(?:SECCIÓN|SECCION|MÓDULO|MODULO)\b/i, label: 'etiqueta genérica de relleno' },
  { re: /\bLQD\b/, label: 'sigla interna' },
  { re: /\bPIEZA\s*\/\s*\d+|\bIDEAS\s*\/\s*\d+/, label: 'etiqueta de relleno' }
];

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'renders' || entry.name === 'lib' || entry.name === 'soundboard' || entry.name.startsWith('.')) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (/\.html$/i.test(entry.name)) out.push(full);
  }
  return out;
}

function visibleLines(html) {
  const lines = html.split(/\r?\n/);
  const out = [];
  let inBlock = null;
  for (let i = 0; i < lines.length; i++) {
    let line = lines[i];
    if (inBlock) {
      if (line.includes(inBlock)) inBlock = null;
      continue;
    }
    const style = line.indexOf('<style');
    const script = line.indexOf('<script');
    const comment = line.indexOf('<!--');
    if (style >= 0 && line.indexOf('</style>', style) < 0) { inBlock = '</style>'; continue; }
    if (script >= 0 && line.indexOf('</script>', script) < 0) { inBlock = '</script>'; continue; }
    if (comment >= 0 && line.indexOf('-->', comment) < 0) { inBlock = '-->'; continue; }
    line = line.replace(/<[^>]*>/g, ' ').replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&');
    out.push({ number: i + 1, text: line });
  }
  return out;
}

function checkFontSizes(file, html, errors) {
  const lines = html.split(/\r?\n/);
  lines.forEach((line, index) => {
    const regex = /font-size\s*:\s*([\d.]+)\s*(px|vmin|vw|vh)\b/gi;
    let match;
    while ((match = regex.exec(line)) !== null) {
      const value = Number(match[1]);
      const unit = match[2].toLowerCase();
      if ((unit === 'px' && value < 18) || ((unit === 'vmin' || unit === 'vw') && value < 1.7)) {
        errors.push({
          file,
          line: index + 1,
          label: `micro-texto (${match[0].trim()} ≈ menos de 18 px en 1080)`
        });
      }
    }
  });
}

function contentStrings(projectFile) {
  const config = JSON.parse(fs.readFileSync(projectFile, 'utf8').replace(/^\uFEFF/, ''));
  const values = [];
  const push = (where, value) => {
    if (typeof value === 'string' && value.trim()) values.push({ where, value });
  };
  push('title', config.title);
  const content = config.content || {};
  for (const key of ['kicker', 'subtitle', 'closeKicker', 'close', 'disclaimer']) {
    push(`content.${key}`, content[key]);
  }
  for (const [i, line] of (content.lines || []).entries()) push(`content.lines[${i}]`, line);
  const elements = config.elements;
  if (elements && typeof elements === 'object' && !Array.isArray(elements)) {
    for (const [id, def] of Object.entries(elements)) {
      if (def && def.type === 'text') push(`elements.${id}.value`, def.value);
    }
  }
  return values;
}

function lineAt(text, index) {
  return text.slice(0, index).split(/\r?\n/).length;
}

function validateProjectElements(projectFile, warnings) {
  const projectDir = path.dirname(projectFile);
  let config;
  try {
    config = JSON.parse(fs.readFileSync(projectFile, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    return; // el lint editorial ya reporta el proyecto; acá solo elements
  }
  const validation = validateElements(projectDir, config);
  for (const error of validation.errors) {
    errors.push({ file: projectFile, line: 0, label: `elements: ${error.where}: ${error.message}` });
  }

  // Timeline: referencias de subtítulos { "el": "<id>" }.
  const timelinePath = path.resolve(projectDir, config.timeline || 'timeline.json');
  let timeline = null;
  if (fs.existsSync(timelinePath)) {
    try {
      timeline = JSON.parse(fs.readFileSync(timelinePath, 'utf8').replace(/^\uFEFF/, ''));
    } catch {
      errors.push({ file: timelinePath, line: 0, label: 'timeline: JSON inválido.' });
    }
  }
  if (timeline) {
    const resolved = resolveTimeline(timeline, validation.registry);
    for (const error of resolved.errors) {
      errors.push({ file: timelinePath, line: 0, label: `elements: ${error.where}: ${error.message}` });
    }
  }

  // Escena: referencias data-el y compatibilidad con el tipo declarado.
  const scenePath = path.resolve(projectDir, config.scene || 'scene/index.html');
  const usedIds = new Set();
  const sceneHaystack = [];
  if (timeline) {
    for (const cue of (timeline.subtitles || [])) {
      for (const line of (cue && cue.lines) || []) {
        if (line && typeof line === 'object' && typeof line.el === 'string') usedIds.add(line.el);
      }
    }
    sceneHaystack.push(JSON.stringify(timeline));
  }
  if (fs.existsSync(scenePath)) {
    const html = fs.readFileSync(scenePath, 'utf8');
    sceneHaystack.push(html);
    // JS/CSS de la escena también cuentan como uso (window.__ELEMENTS__).
    for (const entry of fs.readdirSync(path.dirname(scenePath), { withFileTypes: true })) {
      if (!entry.isFile()) continue;
      if (!/\.(js|css|mjs)$/i.test(entry.name)) continue;
      try { sceneHaystack.push(fs.readFileSync(path.join(path.dirname(scenePath), entry.name), 'utf8')); } catch {}
    }
    const raw = (config.elements && typeof config.elements === 'object' && !Array.isArray(config.elements)) ? config.elements : {};
    const tagRe = /<([a-zA-Z][\w-]*)\b([^>]*?)\bdata-el\s*=\s*(["'])([^"']+)\3([^>]*)>/g;
    let match;
    while ((match = tagRe.exec(html)) !== null) {
      const tag = match[1].toLowerCase();
      const id = match[4];
      const line = lineAt(html, match.index);
      usedIds.add(id);
      if (!Object.prototype.hasOwnProperty.call(raw, id)) {
        errors.push({ file: scenePath, line, label: `data-el="${id}": no existe en project.json → elements.` });
        continue;
      }
      const def = raw[id];
      const type = def && def.type;
      if (type === 'image') {
        if (tag !== 'img') {
          errors.push({ file: scenePath, line, label: `data-el="${id}": es de tipo image y apunta a <${tag}>; tiene que ser <img>.` });
        }
      } else if (type === 'text') {
        if (NON_TEXT_TAGS.has(tag.toUpperCase())) {
          errors.push({ file: scenePath, line, label: `data-el="${id}": es de tipo text y apunta a <${tag}>; usá un elemento de texto.` });
        } else {
          const openEnd = match.index + match[0].length;
          const closeIdx = html.toLowerCase().indexOf(`</${tag}`, openEnd);
          if (closeIdx >= 0) {
            const inner = html.slice(openEnd, closeIdx).replace(/<!--[\s\S]*?-->/g, '');
            if (/<[a-zA-Z][^>]*>/.test(inner)) {
              errors.push({ file: scenePath, line, label: `data-el="${id}": es de tipo text y <${tag}> contiene hijos HTML; usá un nodo de solo texto.` });
            }
          }
        }
      }
    }
  }

  // Elementos declarados pero no referenciados en ningún lado: advertencia, no error.
  const haystack = sceneHaystack.join('\n');
  for (const id of Object.keys(validation.registry)) {
    if (usedIds.has(id)) continue;
    const re = new RegExp(`\\b${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`);
    if (!re.test(haystack)) {
      warnings.push({ file: projectFile, line: 0, label: `elements.${id}: declarado pero no utilizado.` });
    }
  }
}

const errors = [];
const warnings = [];
const files = roots.flatMap(root => fs.existsSync(root) ? walk(root) : []);

for (const file of files) {
  const html = fs.readFileSync(file, 'utf8');
  for (const { number, text } of visibleLines(html)) {
    for (const rule of TEXT_RULES) {
      if (rule.re.test(text)) {
        errors.push({ file, line: number, label: `${rule.label}: "${text.trim().slice(0, 80)}"` });
      }
    }
  }
  checkFontSizes(file, html, errors);
}

const projectFiles = [];
if (singleProjectDir) {
  projectFiles.push(path.join(singleProjectDir, 'project.json'));
} else {
  for (const entry of fs.readdirSync(path.join(KIT_ROOT, 'projects'), { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const file = path.join(KIT_ROOT, 'projects', entry.name, 'project.json');
    if (fs.existsSync(file)) projectFiles.push(file);
  }
}

for (const file of projectFiles) {
  for (const { where, value } of contentStrings(file)) {
    for (const rule of TEXT_RULES) {
      if (rule.re.test(value)) {
        errors.push({ file, line: 0, label: `${where}: ${rule.label}: "${value.slice(0, 80)}"` });
      }
    }
  }
  validateProjectElements(file, warnings);
}

console.log(`Lint editorial — ${files.length} escena(s) y ${projectFiles.length} project.json\n`);

if (errors.length) {
  for (const error of errors) {
    const location = path.relative(KIT_ROOT, error.file) + (error.line ? `:${error.line}` : '');
    console.log(`  ERROR ${location}  ${error.label}`);
  }
  console.log(`\n${errors.length} problema(s). Corregí antes de renderizar.`);
  process.exit(1);
}

if (warnings.length) {
  for (const warning of warnings) {
    const location = path.relative(KIT_ROOT, warning.file) + (warning.line ? `:${warning.line}` : '');
    console.log(`  AVISO ${location}  ${warning.label}`);
  }
  console.log('');
}

console.log('  OK: sin metadatos de producción, micro-textos ni etiquetas de relleno.');
