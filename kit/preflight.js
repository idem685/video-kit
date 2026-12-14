#!/usr/bin/env node
/**
 * preflight.js — diagnóstico de solo lectura de una producción.
 *
 * Orquesta y agrega información; no reimplementa reglas de otros módulos:
 *   - carga de proyecto y binarios: project.js
 *   - validación de elements/data-el/refs {el}: elements.js
 *   - validación estructural de timeline: timeline.js
 *   - análisis de audio/silencios: audio-analysis.js
 *
 * No escribe archivos, no crea directorios, no llama startRun (no escribe
 * runs.jsonl), no lanza Chromium y no ejecuta FFmpeg con salida a archivo.
 *
 * Uso:
 *   node kit/preflight.js --project projects/<slug> [--json] [--no-audio]
 *                         [--no-hash] [--silence-db -35] [--silence-min 0.25]
 *                         [--max-hash-bytes 52428800] [--assets-only]
 *
 * Exit: 0 si summary.blocking === 0; 1 si hay blocking o argumentos/proyecto inválidos.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { arg, flag, loadProject } = require('./project');
const elementsLib = require('./elements');
const { validateTimeline } = require('./timeline');
const { probeAudio, analyzeAudioFile } = require('./audio-analysis');

const SCHEMA_VERSION = 1;
const DEFAULT_MAX_HASH_BYTES = 52428800;
const DURATION_TOLERANCE_SEC = 0.05;

const KIND_BY_EXT = new Map(Object.entries({
  png: 'image', jpg: 'image', jpeg: 'image', webp: 'image', gif: 'image', svg: 'image',
  bmp: 'image', avif: 'image', tif: 'image', tiff: 'image',
  wav: 'audio', mp3: 'audio', ogg: 'audio', m4a: 'audio', aiff: 'audio', aif: 'audio', flac: 'audio',
  mp4: 'video', mov: 'video', webm: 'video', mkv: 'video',
  ttf: 'font', otf: 'font', woff: 'font', woff2: 'font',
  json: 'data', txt: 'text', md: 'text'
}));

const STARTER_CONTENT_LINES = [
  'Primera línea de contenido',
  'Segunda línea de contenido',
  'Tercera línea de contenido'
];

function parseNumberArg(name, fallback, { integer = false, positive = false } = {}) {
  const raw = arg(name, null);
  if (raw === null) return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || (integer && !Number.isInteger(value)) || (positive && value <= 0)) {
    console.error(`Argumento inválido --${name}: ${raw}`);
    process.exit(1);
  }
  return value;
}

function isPlainObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function toPosix(value) {
  return String(value).replace(/\\/g, '/');
}

function normalizeRefPath(value) {
  const raw = String(value === undefined || value === null ? '' : value).trim();
  if (!raw) return null;
  const withoutSuffix = raw.split(/[?#]/)[0];
  const normalized = path.posix.normalize(toPosix(withoutSuffix));
  if (!normalized || normalized === '.' || normalized.startsWith('../') || path.posix.isAbsolute(normalized)) return null;
  return normalized;
}

function sha1File(file) {
  const hash = crypto.createHash('sha1');
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.alloc(1024 * 1024);
    let position = 0;
    let read;
    while ((read = fs.readSync(fd, buf, 0, buf.length, position)) > 0) {
      hash.update(buf.subarray(0, read));
      position += read;
    }
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest('hex');
}

function pngDimensionsFromBuffer(buf) {
  if (buf.length < 24) return null;
  if (buf[0] !== 0x89 || buf[1] !== 0x50 || buf[2] !== 0x4e || buf[3] !== 0x47) return null;
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  return width > 0 && height > 0 ? { width, height } : null;
}

function jpegDimensionsFromBuffer(buf) {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < buf.length) {
    if (buf[i] !== 0xff) { i++; continue; }
    const marker = buf[i + 1];
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { i += 2; continue; }
    const len = buf.readUInt16BE(i + 2);
    if (len < 2) return null;
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      if (i + 9 >= buf.length) return null;
      const height = buf.readUInt16BE(i + 5);
      const width = buf.readUInt16BE(i + 7);
      return width > 0 && height > 0 ? { width, height } : null;
    }
    i += 2 + len;
  }
  return null;
}

function readImageDimensions(file, format) {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(65536);
    const read = fs.readSync(fd, buf, 0, buf.length, 0);
    const slice = buf.subarray(0, read);
    if (format === 'png') return pngDimensionsFromBuffer(slice);
    if (format === 'jpg' || format === 'jpeg') return jpegDimensionsFromBuffer(slice);
    return null;
  } catch {
    return null;
  } finally {
    if (fd !== undefined) {
      try { fs.closeSync(fd); } catch {}
    }
  }
}

function walkFiles(rootDir, options = {}) {
  const skipHidden = options.skipHidden !== false;
  const out = [];
  if (!fs.existsSync(rootDir)) return out;
  const walk = dir => {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (skipHidden && entry.name.startsWith('.')) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile()) {
        out.push(full);
      }
    }
  };
  walk(rootDir);
  return out;
}

function isDefaultStarterLines(lines) {
  return Array.isArray(lines)
    && lines.length === STARTER_CONTENT_LINES.length
    && lines.every((value, index) => value === STARTER_CONTENT_LINES[index]);
}

function findProjectMdPlaceholders(text) {
  const markers = [];
  const checks = [
    { re: /^\s*-\s*\.\.\.\s*$/m, label: 'línea "- ..."' },
    { re: /\*\*Pieza \/ objetivo:\*\*\s*\.\.\./, label: '"Pieza / objetivo: ..."' },
    { re: /\*\*Audiencia:\*\*\s*\.\.\./, label: '"Audiencia: ..."' },
    { re: /Apertura \/ completar/, label: '"Apertura / completar"' },
    { re: /^\s*-\s*Etapa creativa actual:\s*\.\.\./m, label: '"Etapa creativa actual: ..."' },
    { re: /^\s*-\s*Próximo paso previsto:\s*\.\.\./m, label: '"Próximo paso previsto: ..."' },
    { re: /^\s*-\s*Controles ejecutados y resultados:\s*\.\.\./m, label: '"Controles ejecutados y resultados: ..."' },
    { re: /\|\s*—\s*\|\s*—\s*\|\s*—\s*\|/, label: 'fila de tabla vacía "| — | — | — |"' }
  ];
  for (const check of checks) {
    if (check.re.test(text)) markers.push(check.label);
  }
  return markers;
}

function extractSceneReferences(source) {
  const refs = new Set();
  const patterns = [
    /(?:src|href)\s*=\s*["']([^"']+)["']/gi,
    /url\(\s*["']?([^"')]+)["']?\s*\)/gi,
    /(?:^|[^\w./-])((?:\.\.?\/)*(?:assets|candidates)\/[A-Za-z0-9_\-./]+\.[A-Za-z0-9]+)/g
  ];
  for (const pattern of patterns) {
    let match;
    while ((match = pattern.exec(source)) !== null) {
      refs.add(match[1].trim());
    }
  }
  return [...refs];
}

function main() {
  const projectArgValue = arg('project', null);
  if (!projectArgValue) {
    console.error('Uso: node kit/preflight.js --project projects/<slug> [--json] [--no-audio] [--no-hash] [--silence-db -35] [--silence-min 0.25] [--max-hash-bytes 52428800] [--assets-only]');
    process.exit(1);
  }
  const jsonOutput = flag('json', false);
  const noAudio = flag('no-audio', false);
  const noHash = flag('no-hash', false);
  const assetsOnly = flag('assets-only', false);
  const silenceDb = parseNumberArg('silence-db', -35);
  const silenceMinSec = parseNumberArg('silence-min', 0.25, { positive: true });
  const maxHashBytes = parseNumberArg('max-hash-bytes', DEFAULT_MAX_HASH_BYTES, { integer: true, positive: true });

  let project;
  try {
    project = loadProject();
  } catch (error) {
    console.error(error && error.message ? error.message : String(error));
    process.exit(1);
  }

  const config = project.config || {};
  const checks = [];
  const pendingHuman = [];
  const notVerifiable = [];

  function addCheck(severity, area, code, message, details) {
    const entry = { id: `${area}.${code}`, area, severity, code, message };
    if (details !== undefined) entry.details = details;
    checks.push(entry);
  }

  function addPending(id, message, context) {
    const entry = { id, message };
    if (context !== undefined) entry.context = context;
    pendingHuman.push(entry);
  }

  const assetsReport = {
    inventory: [],
    duplicates: [],
    missing: [],
    unreferenced: [],
    unsupported: []
  };
  const seenMissing = new Set();
  function addMissing(where, src, resolved) {
    const key = `${where}|${src}|${resolved || ''}`;
    if (seenMissing.has(key)) return;
    seenMissing.add(key);
    const entry = { where, src };
    if (resolved) entry.resolved = resolved;
    assetsReport.missing.push(entry);
  }

  const relPosix = abs => toPosix(path.relative(project.dir, abs));
  const absFromRel = rel => path.resolve(project.dir, rel);

  // --- Proyecto / escena ----------------------------------------------------
  if (!fs.existsSync(project.scenePath) || !fs.statSync(project.scenePath).isFile()) {
    addCheck('blocking', 'project', 'scene_missing', `No existe la escena configurada: ${relPosix(project.scenePath)}.`);
  }
  if (!assetsOnly) {
    const cfgFrames = config.total_frames;
    const cfgDuration = config.duration_sec;
    const cfgFps = config.fps;
    if (Number.isFinite(cfgFrames) && Number.isFinite(cfgDuration) && Number.isFinite(cfgFps)
      && cfgFps > 0 && Math.round(cfgDuration * cfgFps) !== cfgFrames) {
      addCheck(
        'warning',
        'project',
        'frames_duration_mismatch',
        `project.json: total_frames (${cfgFrames}) no coincide con round(duration_sec*fps) (${Math.round(cfgDuration * cfgFps)}).`
      );
    }
    if (isDefaultStarterLines(config.content && config.content.lines)) {
      addCheck('warning', 'project', 'placeholder_content_lines', 'content.lines conserva las líneas placeholder del starter.');
    }
    const projectMdPath = path.join(project.dir, 'PROJECT.md');
    if (fs.existsSync(projectMdPath)) {
      try {
        const text = fs.readFileSync(projectMdPath, 'utf8');
        const markers = findProjectMdPlaceholders(text);
        if (markers.length) {
          addCheck(
            'warning',
            'project',
            'placeholder_project_md',
            `PROJECT.md contiene bloques sin completar (${markers.length}): ${markers.join(', ')}.`,
            { markers }
          );
        }
      } catch (error) {
        addCheck('warning', 'project', 'project_md_unreadable', `No se pudo leer PROJECT.md: ${error.message}`);
      }
    }
  }

  // --- Timeline configurado y validación delegada --------------------------
  let elementsRegistry = null;
  if (!assetsOnly) {
    const validation = elementsLib.validateElements(project.dir, config);
    elementsRegistry = validation.registry;
    for (const error of validation.errors) {
      addCheck('blocking', 'elements', 'error', `${error.where}: ${error.message}`, { where: error.where });
    }
    for (const warning of validation.warnings) {
      addCheck('warning', 'elements', 'warning', `${warning.where}: ${warning.message}`, { where: warning.where });
    }
    const resolved = elementsLib.resolveTimeline(project.timeline, validation.registry);
    for (const error of resolved.errors) {
      addCheck('blocking', 'elements', 'timeline_ref', `${error.where}: ${error.message}`, { where: error.where });
    }
    if (config.timeline) {
      const configuredPath = path.resolve(project.dir, config.timeline);
      if (!fs.existsSync(configuredPath) || !fs.statSync(configuredPath).isFile()) {
        addCheck('blocking', 'timeline', 'missing', `No existe la timeline configurada: ${relPosix(configuredPath)}.`);
      }
    }
    if (project.timeline !== null && project.timeline !== undefined) {
      // Las refs {el} ya se validaron con elements.resolveTimeline; timeline.js
      // valida estructura y no recibe registry para no duplicar esos errores.
      const timelineResult = validateTimeline(project, project.timeline, undefined);
      for (const error of timelineResult.errors) {
        addCheck('blocking', 'timeline', error.code, `${error.path}: ${error.message}`, { path: error.path, code: error.code });
      }
      for (const warning of timelineResult.warnings) {
        addCheck('warning', 'timeline', warning.code, `${warning.path}: ${warning.message}`, { path: warning.path, code: warning.code });
      }
      for (const info of timelineResult.info) {
        addCheck('info', 'timeline', info.code, `${info.path}: ${info.message}`, { path: info.path, code: info.code });
      }
      assetsReport.timeline_ok = timelineResult.ok;
    }
  }

  // --- Inventario de assets/ y candidates/ ---------------------------------
  const inventoryByPath = new Map();
  const roots = [
    { name: 'assets', dir: path.join(project.dir, 'assets') },
    { name: 'candidates', dir: path.join(project.dir, 'candidates') }
  ];
  for (const root of roots) {
    for (const full of walkFiles(root.dir)) {
      const rel = relPosix(full);
      let stat;
      try {
        stat = fs.statSync(full);
      } catch {
        continue;
      }
      const bytes = stat.size;
      const ext = path.extname(full).slice(1).toLowerCase();
      const format = ext || 'bin';
      const kind = KIND_BY_EXT.get(ext) || 'other';
      const entry = {
        path: rel,
        source_root: root.name,
        kind,
        format,
        bytes,
        width: null,
        height: null,
        sha1: null,
        hash_skipped: false,
        referenced_by: [],
        duplicate_group: null
      };
      if (kind === 'image' && (format === 'png' || format === 'jpg' || format === 'jpeg')) {
        const dims = readImageDimensions(full, format);
        if (dims) {
          entry.width = dims.width;
          entry.height = dims.height;
        } else {
          assetsReport.unsupported.push({ path: rel, reason: 'cabecera PNG/JPEG inválida o archivo vacío' });
        }
      }
      if (bytes === 0) {
        assetsReport.unsupported.push({ path: rel, reason: 'archivo vacío (0 bytes)' });
      }
      if (!noHash && bytes > 0 && bytes <= maxHashBytes) {
        try {
          entry.sha1 = sha1File(full);
        } catch {
          entry.sha1 = null;
          entry.hash_skipped = true;
        }
      } else {
        entry.hash_skipped = true;
      }
      assetsReport.inventory.push(entry);
      inventoryByPath.set(rel, entry);
    }
  }

  // Referencias: elements + timeline (source_audio/mix) + escena estática.
  const referenceMap = new Map();
  function markReference(rel, source) {
    if (!rel) return false;
    const entry = inventoryByPath.get(rel);
    if (!entry) return false;
    if (!referenceMap.has(rel)) referenceMap.set(rel, new Set());
    referenceMap.get(rel).add(source);
    return true;
  }

  const rawElements = isPlainObject(config.elements) ? config.elements : {};
  for (const [id, def] of Object.entries(rawElements)) {
    if (!isPlainObject(def) || def.type !== 'image' || typeof def.src !== 'string') continue;
    const normalized = elementsLib.normalizeRelPath(def.src);
    if (normalized.error) continue;
    const rel = normalized.value;
    markReference(rel, `elements:${id}`);
    if (!fs.existsSync(absFromRel(rel))) addMissing(`elements.${id}`, rel);
  }

  if (isPlainObject(project.timeline)) {
    for (const field of ['source_audio', 'mix']) {
      const audioRef = project.timeline[field];
      if (!isPlainObject(audioRef) || typeof audioRef.file !== 'string') continue;
      const normalized = normalizeRefPath(audioRef.file);
      if (!normalized) continue;
      if (normalized.startsWith('assets/') || normalized.startsWith('candidates/')) {
        markReference(normalized, `timeline:${field}`);
        if (!fs.existsSync(absFromRel(normalized))) addMissing(`timeline.${field}`, normalized);
      }
    }
  }

  const sceneRoot = project.sceneDir;
  const sceneFiles = walkFiles(sceneRoot).filter(file => /\.(html?|css|m?js)$/i.test(file));
  const sceneMissingSeen = new Set();
  for (const file of sceneFiles) {
    let text;
    try {
      text = fs.readFileSync(file, 'utf8');
    } catch {
      continue;
    }
    const sceneRel = relPosix(file);
    const sceneDirRel = toPosix(path.dirname(path.relative(project.dir, file)));
    const rawRefs = extractSceneReferences(text);
    for (const raw of rawRefs) {
      const value = raw.trim();
      if (!value) continue;
      if (/^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(value) || value.startsWith('/')) continue;
      const clean = value.split(/[?#]/)[0];
      const candidates = new Set();
      const direct = normalizeRefPath(clean);
      if (direct && (direct.startsWith('assets/') || direct.startsWith('candidates/'))) candidates.add(direct);
      const fromScene = path.posix.normalize(path.posix.join(sceneDirRel, toPosix(clean)));
      if (fromScene && !fromScene.startsWith('../') && (fromScene.startsWith('assets/') || fromScene.startsWith('candidates/'))) {
        candidates.add(fromScene);
      }
      const candidateList = [...candidates];
      let resolvedAny = false;
      for (const rel of candidateList) {
        if (inventoryByPath.has(rel)) {
          markReference(rel, `scene:${sceneRel}`);
          resolvedAny = true;
        } else if (fs.existsSync(absFromRel(rel))) {
          resolvedAny = true;
        }
      }
      if (!resolvedAny && candidateList.length) {
        const primary = (clean.startsWith('assets/') || clean.startsWith('candidates/'))
          ? (direct || candidateList[0])
          : candidateList[0];
        const key = `${sceneRel}|${value}|${primary}`;
        if (!sceneMissingSeen.has(key)) {
          sceneMissingSeen.add(key);
          addMissing(`scene:${sceneRel}`, value, primary);
        }
      }
    }
  }

  for (const entry of assetsReport.inventory) {
    const refs = referenceMap.get(entry.path);
    entry.referenced_by = refs ? [...refs].sort() : [];
  }
  assetsReport.unreferenced = assetsReport.inventory
    .filter(entry => entry.source_root === 'assets' && entry.referenced_by.length === 0)
    .map(entry => entry.path);

  // Duplicados por SHA1 (solo archivos hasheados).
  const bySha1 = new Map();
  for (const entry of assetsReport.inventory) {
    if (!entry.sha1) continue;
    if (!bySha1.has(entry.sha1)) bySha1.set(entry.sha1, []);
    bySha1.get(entry.sha1).push(entry);
  }
  for (const [sha1, entries] of bySha1) {
    if (entries.length < 2) continue;
    const files = entries.map(entry => entry.path).sort();
    assetsReport.duplicates.push({ sha1, files });
    for (const entry of entries) entry.duplicate_group = sha1;
  }
  if (assetsReport.duplicates.length) {
    addCheck('warning', 'assets', 'duplicates', `${assetsReport.duplicates.length} grupo(s) de archivos duplicados por SHA1 en assets/candidates.`);
  }
  if (assetsReport.unsupported.length) {
    addCheck('warning', 'assets', 'unsupported', `${assetsReport.unsupported.length} archivo(s) con formato/cabecera no reconocible o vacíos.`);
  }
  if (assetsReport.unreferenced.length) {
    addCheck(
      'warning',
      'assets',
      'unreferenced',
      `${assetsReport.unreferenced.length} archivo(s) en assets/ sin referencia detectada en elements, timeline ni escena.`,
      { files: assetsReport.unreferenced.slice(0, 20) }
    );
  }
  const sceneMissing = assetsReport.missing.filter(item => String(item.where).startsWith('scene:'));
  if (sceneMissing.length) {
    addCheck(
      'warning',
      'assets',
      'missing_scene_refs',
      `${sceneMissing.length} referencia(s) estática(s) local(es) de escena no resuelven a un archivo existente.`,
      { refs: sceneMissing.slice(0, 20) }
    );
  }
  if (!noHash && assetsReport.inventory.some(entry => entry.hash_skipped && entry.bytes > maxHashBytes)) {
    const skipped = assetsReport.inventory.filter(entry => entry.hash_skipped && entry.bytes > maxHashBytes).length;
    addCheck('info', 'assets', 'hash_skipped', `${skipped} archivo(s) superan --max-hash-bytes y no se hashearon.`);
  }

  // --- assets-manifest.json opcional (O10) ---------------------------------
  const manifestPath = path.join(project.dir, 'assets-manifest.json');
  if (fs.existsSync(manifestPath) && fs.statSync(manifestPath).isFile()) {
    let manifest = null;
    let parseError = null;
    try {
      manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8').replace(/^\uFEFF/, ''));
    } catch (error) {
      parseError = error;
    }
    if (parseError) {
      addCheck('warning', 'assets_manifest', 'invalid', `assets-manifest.json no es JSON válido: ${parseError.message}`);
    } else if (!isPlainObject(manifest) || !Array.isArray(manifest.assets)) {
      addCheck('warning', 'assets_manifest', 'invalid_structure', 'assets-manifest.json debe ser un objeto con "assets" como array.');
    } else {
      manifest.assets.forEach((item, index) => {
        if (!isPlainObject(item)) {
          addCheck('warning', 'assets_manifest', 'item_invalid', `assets-manifest.json → assets[${index}] no es un objeto.`);
          return;
        }
        const id = typeof item.id === 'string' && item.id.trim() ? item.id : `item_${index}`;
        if (item.id !== undefined && (typeof item.id !== 'string' || !item.id.trim())) {
          addCheck('warning', 'assets_manifest', 'field_invalid', `assets-manifest.json → assets[${index}].id debe ser un string no vacío.`, { index, field: 'id' });
        }
        for (const field of ['kind', 'role', 'source', 'author', 'url', 'license']) {
          if (item[field] !== undefined && item[field] !== null && typeof item[field] !== 'string') {
            addCheck('warning', 'assets_manifest', 'field_invalid', `assets-manifest.json → assets[${index}].${field} debe ser string.`, { index, field });
          }
        }
        if (item.verified !== undefined && typeof item.verified !== 'boolean') {
          addCheck('warning', 'assets_manifest', 'field_invalid', `assets-manifest.json → assets[${index}].verified debe ser boolean.`, { index, field: 'verified' });
        }
        if (item.appearances !== undefined && !Array.isArray(item.appearances)) {
          addCheck('warning', 'assets_manifest', 'field_invalid', `assets-manifest.json → assets[${index}].appearances debe ser un array.`, { index, field: 'appearances' });
        }
        let fileRel = null;
        if (item.file !== undefined && item.file !== null && typeof item.file !== 'string') {
          addCheck('warning', 'assets_manifest', 'field_invalid', `assets-manifest.json → assets[${index}].file debe ser string.`, { index, field: 'file' });
        } else if (typeof item.file === 'string' && item.file.trim()) {
          fileRel = normalizeRefPath(item.file);
          if (!fileRel) {
            addCheck('warning', 'assets_manifest', 'file_invalid', `assets-manifest.json → assets[${index}].file no es una ruta relativa válida: ${item.file}.`, { index, field: 'file' });
          } else if (!fs.existsSync(absFromRel(fileRel))) {
            addCheck('warning', 'assets_manifest', 'file_missing', `assets-manifest.json → assets[${index}].file no existe en el proyecto: ${fileRel}.`, { index, field: 'file', file: fileRel });
          }
        }
        let statusValue = null;
        if (item.status !== undefined && item.status !== null) {
          if (typeof item.status !== 'string') {
            addCheck('warning', 'assets_manifest', 'field_invalid', `assets-manifest.json → assets[${index}].status debe ser string.`, { index, field: 'status' });
          } else {
            statusValue = item.status.trim().toLowerCase();
            if (!['available', 'candidate', 'assigned', 'discarded'].includes(statusValue)) {
              addCheck('warning', 'assets_manifest', 'status_invalid', `assets-manifest.json → assets[${index}].status desconocido: ${item.status}.`, { index, field: 'status' });
            }
          }
        }
        const referenced = Boolean(fileRel && referenceMap.has(fileRel) && referenceMap.get(fileRel).size > 0);
        const explicitlyNonProduction = !referenced && (statusValue === 'candidate' || statusValue === 'discarded');
        if (item.verified !== true && !explicitlyNonProduction) {
          addPending(
            `assets_manifest.${id}`,
            `Asset "${id}" del manifiesto sin procedencia/licencia confirmada (verified !== true).`,
            {
              id: item.id ?? null,
              file: item.file ?? null,
              kind: item.kind ?? null,
              role: item.role ?? null,
              status: item.status ?? null,
              verified: item.verified ?? null,
              appearances: Array.isArray(item.appearances) ? item.appearances : null
            }
          );
        }
      });
    }
  }

  // --- Audio (sin duplicar mediciones de audio.js sobre mezclas) -----------
  const audioReport = { mix: null, source: null, warnings: [] };
  if (!assetsOnly) {
    const mixConfig = isPlainObject(config.audio) && typeof config.audio.mix === 'string'
      ? config.audio.mix.trim()
      : '';
    if (mixConfig) {
      const mixRel = toPosix(mixConfig);
      const mixAbs = absFromRel(mixRel);
      const mixExists = fs.existsSync(mixAbs) && fs.statSync(mixAbs).isFile();
      const mixEntry = { path: mixRel, exists: mixExists, checked: false };
      if (!mixExists) {
        addCheck('blocking', 'audio', 'mix_missing', `No existe la mezcla configurada en project.json → audio.mix: ${mixRel}.`);
        addMissing('project.audio.mix', mixRel);
        audioReport.mix = mixEntry;
      } else if (noAudio) {
        mixEntry.skipped = true;
        audioReport.mix = mixEntry;
      } else {
        try {
          const probe = probeAudio(project, mixAbs);
          const delta = probe.duration_sec === null ? null : Number((probe.duration_sec - project.duration).toFixed(6));
          const durationOk = delta !== null && Math.abs(delta) <= DURATION_TOLERANCE_SEC;
          mixEntry.checked = true;
          mixEntry.probe = probe;
          mixEntry.duration_delta_sec = delta;
          mixEntry.duration_ok = durationOk;
          // La medición ebur128 de la mezcla es responsabilidad de audio.js.
          mixEntry.loudness_measured_by_preflight = false;
          if (!durationOk) {
            addCheck(
              'blocking',
              'audio',
              'mix_duration_mismatch',
              delta === null
                ? `No se pudo determinar la duración de la mezcla ${mixRel}.`
                : `audio.mix dura ${probe.duration_sec} s y el proyecto espera ${project.duration} s (tolerancia ±${DURATION_TOLERANCE_SEC} s).`,
              { duration_sec: probe.duration_sec, project_duration_sec: project.duration, delta_sec: delta }
            );
          }
        } catch (error) {
          mixEntry.checked = true;
          mixEntry.error = error.message;
          addCheck('blocking', 'audio', 'mix_probe_failed', `No se pudo inspeccionar audio.mix (${mixRel}): ${error.message}`);
        }
        audioReport.mix = mixEntry;
      }
    }

    const sourceRef = isPlainObject(project.timeline)
      && isPlainObject(project.timeline.source_audio)
      && typeof project.timeline.source_audio.file === 'string'
      ? project.timeline.source_audio.file.trim()
      : '';
    if (sourceRef) {
      const sourceRel = toPosix(sourceRef);
      const sourceAbs = absFromRel(sourceRel);
      const sourceExists = fs.existsSync(sourceAbs) && fs.statSync(sourceAbs).isFile();
      const sourceEntry = { path: sourceRel, exists: sourceExists, checked: false };
      if (!sourceExists) {
        addCheck('warning', 'audio', 'source_missing', `No existe la locución/fuente declarada en timeline.source_audio.file: ${sourceRel}.`);
        addMissing('timeline.source_audio.file', sourceRel);
        audioReport.source = sourceEntry;
      } else if (noAudio) {
        sourceEntry.skipped = true;
        audioReport.source = sourceEntry;
      } else {
        try {
          const analysis = analyzeAudioFile(project, sourceAbs, {
            fps: project.fps,
            totalFrames: project.frames,
            silenceDb,
            minDurationSec: silenceMinSec
          });
          sourceEntry.checked = true;
          sourceEntry.analysis = analysis;
          for (const warning of analysis.warnings) {
            const entry = { ...warning, source: 'source_audio' };
            audioReport.warnings.push(entry);
            addCheck('warning', 'audio', `source_${warning.code}`, warning.message, warning.details);
          }
        } catch (error) {
          sourceEntry.checked = true;
          sourceEntry.error = error.message;
          addCheck('warning', 'audio', 'source_analysis_failed', `No se pudo analizar la locución/fuente (${sourceRel}): ${error.message}`);
        }
        audioReport.source = sourceEntry;
      }
    }
  }

  // --- No verifiable explícito ---------------------------------------------
  notVerifiable.push({
    id: 'assets.identity',
    message: 'La identidad visual de personas, lugares o acontecimientos no se verifica automáticamente; requiere confirmación humana.'
  });
  notVerifiable.push({
    id: 'assets.rights',
    message: 'Los permisos legales y licencias reales no se verifican automáticamente; solo se registra lo declarado.'
  });
  notVerifiable.push({
    id: 'visual.quality',
    message: 'La calidad estética, la jerarquía visual y la intención editorial no son verificables automáticamente.'
  });

  const summary = {
    blocking: checks.filter(check => check.severity === 'blocking').length,
    warning: checks.filter(check => check.severity === 'warning').length,
    info: checks.filter(check => check.severity === 'info').length,
    pending_human: pendingHuman.length,
    not_verifiable: notVerifiable.length
  };

  const report = {
    schema_version: SCHEMA_VERSION,
    tool: 'preflight',
    generated_at: new Date().toISOString(),
    project: {
      name: config.name || path.basename(project.dir),
      width: project.width,
      height: project.height,
      fps: project.fps,
      duration_sec: project.duration,
      total_frames: project.frames,
      audio_configured: Boolean(mixConfigForReport(project))
    },
    summary,
    checks,
    assets: assetsReport,
    audio: audioReport,
    pending_human: pendingHuman,
    not_verifiable: notVerifiable
  };
  if (isPlainObject(project.timeline)) {
    report.timeline = {
      present: true,
      ok: assetsReport.timeline_ok === undefined ? null : assetsReport.timeline_ok
    };
  } else {
    report.timeline = { present: false, ok: null };
  }
  delete assetsReport.timeline_ok;

  const exitCode = summary.blocking === 0 ? 0 : 1;
  if (jsonOutput) {
    process.stdout.write(JSON.stringify(report, null, 2) + '\n');
  } else {
    process.stdout.write(formatHuman(report) + '\n');
  }
  process.exit(exitCode);
}

function mixConfigForReport(project) {
  return isPlainObject(project.config && project.config.audio) && typeof project.config.audio.mix === 'string'
    ? project.config.audio.mix.trim()
    : '';
}

function formatHuman(report) {
  const lines = [];
  const { project, summary, checks, assets, audio, pending_human: pending, not_verifiable: notVerifiable } = report;
  const blocking = checks.filter(check => check.severity === 'blocking');
  const warnings = checks.filter(check => check.severity === 'warning');
  lines.push(`Preflight — ${project.name}`);
  lines.push(`Proyecto: ${project.width}x${project.height} @ ${project.fps} fps · ${project.duration_sec} s (${project.total_frames} frames) · audio: ${project.audio_configured ? 'configurado' : 'sin mezcla'}`);
  lines.push(`Resumen: ${summary.blocking} bloqueante(s) · ${summary.warning} warning(s) · ${summary.info} info · ${summary.pending_human} pendiente(s) humanos · ${summary.not_verifiable} no verificable(s)`);

  lines.push(`Bloqueantes:${blocking.length ? '' : ' (ninguno)'}`);
  for (const check of blocking.slice(0, 2)) lines.push(`  - [${check.area}] ${check.message}`);
  if (blocking.length > 2) lines.push(`  … y ${blocking.length - 2} más`);

  lines.push(`Warnings:${warnings.length ? '' : ' (ninguno)'}`);
  for (const check of warnings.slice(0, 3)) lines.push(`  - [${check.area}] ${check.message}`);
  if (warnings.length > 3) lines.push(`  … y ${warnings.length - 3} más`);

  const assetsCount = assets.inventory.filter(entry => entry.source_root === 'assets').length;
  const candidatesCount = assets.inventory.filter(entry => entry.source_root === 'candidates').length;
  lines.push(`Inventario: ${assetsCount} en assets (${assets.unreferenced.length} sin referencia) · ${candidatesCount} en candidates · ${assets.duplicates.length} grupo(s) duplicado(s) · ${assets.missing.length} faltante(s)`);
  lines.push(`Duplicados: ${assets.duplicates.length
    ? assets.duplicates.slice(0, 3).map(group => `${group.sha1.slice(0, 8)}: ${group.files.join(', ')}`).join('; ')
    : '(ninguno)'}`);
  lines.push(`Faltantes: ${assets.missing.length
    ? assets.missing.slice(0, 3).map(item => `${item.where} -> ${item.src}`).join('; ')
    : '(ninguno)'}`);

  let audioText = 'sin mezcla configurada';
  if (audio.mix) {
    if (!audio.mix.exists) audioText = `mezcla FALTA (${audio.mix.path})`;
    else if (audio.mix.skipped) audioText = `mezcla presente, sin inspeccionar (${audio.mix.path})`;
    else if (audio.mix.error) audioText = `mezcla con error de inspección (${audio.mix.path})`;
    else audioText = `mezcla ${audio.mix.duration_ok ? 'OK' : 'duración no coincide'} (${audio.mix.path}, ${audio.mix.probe && audio.mix.probe.duration_sec !== null ? audio.mix.probe.duration_sec : '?'} s)`;
  }
  if (audio.source) {
    if (!audio.source.exists) audioText += ` · locución falta (${audio.source.path})`;
    else if (audio.source.skipped) audioText += ` · locución sin analizar (${audio.source.path})`;
    else if (audio.source.error) audioText += ` · locución con error (${audio.source.path})`;
    else {
      const analysis = audio.source.analysis;
      const silences = analysis.silence_analysis.silences;
      const shortCount = silences.filter(item => item.classification === 'short').length;
      const longCount = silences.filter(item => item.classification === 'long').length;
      audioText += ` · locución: ${silences.length} silencio(s) (${shortCount} short, ${longCount} long) · voice_segments_approx approximate=true editorial=false · ${analysis.warnings.length} warning(s)`;
    }
  }
  lines.push(`Audio: ${audioText}`);

  lines.push(`Pendientes humanos:${pending.length ? '' : ' (ninguno)'}`);
  for (const item of pending.slice(0, 2)) lines.push(`  - ${item.message}`);
  if (pending.length > 2) lines.push(`  … y ${pending.length - 2} más`);

  lines.push(`No verificable: ${notVerifiable.map(item => item.id).join(', ')}`);
  return lines.slice(0, 25).join('\n');
}

main();
