#!/usr/bin/env node
/**
 * elements.js — registro centralizado de textos e imágenes compartidos.
 *
 * `project.json → elements` es un diccionario plano id → definición:
 *   - text:  { "type": "text",  "value": "..." }
 *   - image: { "type": "image", "src": "assets/foto.png", "alt": "..." }
 *
 * Las rutas `src` son SIEMPRE relativas a la raíz del proyecto (nunca a
 * scene/index.html). Este módulo las normaliza, comprueba que existan y que no
 * escapen del proyecto, y las convierte en URL file:// para el navegador.
 *
 * Es la única implementación compartida por render.js, contact.js,
 * check-determinism.js y lint-scenes.js:
 *   - browserPayload(project)      valida registro, rutas y subtítulos y arma
 *                                  los datos que recibe la escena.
 *   - attachSceneData(page, p)     inyecta __PROJECT__, __TIMELINE__ (copia con
 *                                  subtítulos resueltos) y __ELEMENTS__ + el
 *                                  bootstrap de hidratación antes de cargar la
 *                                  página.
 *   - waitSceneElements(page)      hidrata data-el y espera imágenes.
 *   - fingerprintElements()        huella para computeHashes (visual_hash).
 *
 * La hidratación solo escribe contenido (textContent / src / alt). El estilo y
 * la composición siguen siendo responsabilidad de HTML/CSS/JS de la escena.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { pathToFileURL } = require('url');

const ID_RE = /^[a-z][a-z0-9_]*$/;
const LARGE_FILE_BYTES = 5 * 1024 * 1024;
const NON_TEXT_TAGS = new Set([
  'IMG', 'INPUT', 'BR', 'HR', 'VIDEO', 'AUDIO', 'SOURCE', 'CANVAS', 'SVG',
  'PICTURE', 'TRACK', 'EMBED', 'OBJECT', 'IFRAME', 'TEXTAREA', 'SELECT'
]);

function normalizeRelPath(value) {
  let text = String(value === undefined || value === null ? '' : value).trim();
  if (!text) return { error: 'src vacío.' };
  text = text.replace(/\\/g, '/');
  if (/^[a-zA-Z]:\//.test(text) || text.startsWith('/') || text.startsWith('//')) {
    return { error: `src "${value}" debe ser una ruta relativa a la raíz del proyecto (sin / inicial ni unidad).` };
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(text)) {
    return { error: `src "${value}" no puede ser una URL absoluta; usá una ruta relativa a la raíz del proyecto.` };
  }
  const normalized = path.posix.normalize(text);
  if (!normalized || normalized === '.' || normalized === '..' || normalized.startsWith('../')) {
    return { error: `src "${value}" sale del directorio del proyecto.` };
  }
  return { value: normalized };
}

function fileFingerprint(abs) {
  const stat = fs.statSync(abs);
  if (stat.size >= LARGE_FILE_BYTES) return `meta:${stat.size}:${Math.round(stat.mtimeMs)}`;
  return crypto.createHash('sha1').update(fs.readFileSync(abs)).digest('hex');
}

function formatErrors(errors) {
  return errors.map(error => `[elements] ${error.where}: ${error.message}`).join('\n');
}

/**
 * Valida el registro `elements` completo (estructura, tipos, ids, rutas,
 * existencia de imágenes). Devuelve el registro normalizado con `abs` y `url`.
 */
function validateElements(projectDir, config) {
  const errors = [];
  const warnings = [];
  const registry = {};
  const raw = config ? config.elements : undefined;

  if (raw === undefined || raw === null) {
    return { ok: true, errors, warnings, registry, declared: null };
  }
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    errors.push({ where: 'project.json → elements', message: 'debe ser un objeto (diccionario id → definición).' });
    return { ok: false, errors, warnings, registry, declared: raw };
  }

  for (const id of Object.keys(raw).sort()) {
    const where = `elements.${id}`;
    const def = raw[id];
    if (!ID_RE.test(id)) {
      errors.push({ where, message: 'id inválido: usá minúsculas, números y guion bajo, empezando con una letra (ej. subject_name).' });
      continue;
    }
    if (!def || typeof def !== 'object' || Array.isArray(def)) {
      errors.push({ where, message: 'la definición debe ser un objeto { type, ... }.' });
      continue;
    }
    if (def.type === 'text') {
      if (typeof def.value !== 'string' || !def.value.length) {
        errors.push({ where, message: 'los elementos text requieren "value" como string no vacío.' });
        continue;
      }
      registry[id] = { type: 'text', value: def.value };
      continue;
    }
    if (def.type === 'image') {
      if (typeof def.src !== 'string' || !def.src.trim()) {
        errors.push({ where, message: 'los elementos image requieren "src" relativo a la raíz del proyecto (ej. "assets/foto.png").' });
        continue;
      }
      if (def.alt !== undefined && typeof def.alt !== 'string') {
        errors.push({ where, message: '"alt" debe ser un string.' });
        continue;
      }
      const normalized = normalizeRelPath(def.src);
      if (normalized.error) {
        errors.push({ where, message: normalized.error });
        continue;
      }
      const abs = path.resolve(projectDir, normalized.value);
      const rel = path.relative(projectDir, abs);
      if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
        errors.push({ where, message: `src "${def.src}" sale del directorio del proyecto.` });
        continue;
      }
      if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
        errors.push({ where, message: `el recurso "${normalized.value}" no existe (las rutas se resuelven desde la raíz del proyecto).` });
        continue;
      }
      registry[id] = {
        type: 'image',
        src: normalized.value,
        abs,
        url: pathToFileURL(abs).href,
        alt: def.alt
      };
      continue;
    }
    errors.push({ where, message: `type "${String(def.type)}" no soportado; usá "text" o "image".` });
  }

  return { ok: errors.length === 0, errors, warnings, registry, declared: raw };
}

/**
 * Resuelve referencias de subtítulos a elements. Acepta líneas literales
 * (string) o referencias tipadas { "el": "<id>" } de tipo text. Devuelve una
 * copia de la timeline (nunca modifica la original) y la lista de errores.
 */
function resolveTimeline(timeline, registry) {
  const errors = [];
  if (!timeline || !Array.isArray(timeline.subtitles)) {
    return { timeline, errors };
  }
  let clone = null;
  const ensureClone = () => {
    if (!clone) clone = JSON.parse(JSON.stringify(timeline));
  };
  timeline.subtitles.forEach((cue, ci) => {
    if (!cue || !Array.isArray(cue.lines)) return;
    cue.lines.forEach((line, li) => {
      if (typeof line === 'string') return;
      const where = `timeline.subtitles[${ci}].lines[${li}]`;
      if (!line || typeof line !== 'object' || Array.isArray(line)
        || typeof line.el !== 'string' || Object.keys(line).length !== 1) {
        errors.push({ where, message: 'entrada inválida: usá un string literal o una referencia { "el": "<id>" }.' });
        return;
      }
      const def = Object.prototype.hasOwnProperty.call(registry || {}, line.el) ? registry[line.el] : null;
      if (!def) {
        errors.push({ where, message: `referencia a "${line.el}" inexistente en project.json → elements.` });
        return;
      }
      if (def.type !== 'text') {
        errors.push({ where, message: `referencia a "${line.el}" debe ser de tipo text (es ${def.type}).` });
        return;
      }
      ensureClone();
      clone.subtitles[ci].lines = clone.subtitles[ci].lines.map((item, idx) => (idx === li ? def.value : item));
    });
  });
  return { timeline: clone || timeline, errors };
}

/**
 * Huella estable de elements para visual_hash. Devuelve null si el proyecto no
 * declara elements (o es {}), para no alterar el hash de proyectos anteriores.
 * Incluye textos, rutas normalizadas, alt y el contenido de cada imagen.
 */
function fingerprintElements(projectDir, config) {
  const raw = config ? config.elements : undefined;
  if (raw === undefined || raw === null) return null;
  if (typeof raw === 'object' && !Array.isArray(raw) && Object.keys(raw).length === 0) return null;
  const entries = [];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    entries.push({ invalid: String(raw) });
  } else {
    for (const id of Object.keys(raw).sort()) {
      const def = raw[id] || {};
      if (def.type === 'text') {
        entries.push({ id, type: 'text', value: def.value === undefined ? null : def.value });
      } else if (def.type === 'image') {
        let file = 'missing';
        let normalizedSrc = typeof def.src === 'string' ? def.src.replace(/\\/g, '/') : null;
        if (typeof def.src === 'string') {
          const norm = normalizeRelPath(def.src);
          if (!norm.error) {
            normalizedSrc = norm.value;
            const abs = path.resolve(projectDir, norm.value);
            const rel = path.relative(projectDir, abs);
            if (rel && !rel.startsWith('..') && !path.isAbsolute(rel) && fs.existsSync(abs) && fs.statSync(abs).isFile()) {
              file = fileFingerprint(abs);
            }
          }
        }
        entries.push({ id, type: 'image', src: normalizedSrc, alt: typeof def.alt === 'string' ? def.alt : null, file });
      } else {
        entries.push({ id, type: def && def.type !== undefined ? String(def.type) : null });
      }
    }
  }
  return crypto.createHash('sha1').update(JSON.stringify(entries)).digest('hex');
}

/**
 * Datos que reciben las escenas. Lanza un error identificable si el registro,
 * las rutas de imagen o las referencias de subtítulos no son válidos.
 */
function browserPayload(project) {
  const validation = validateElements(project.dir, project.config);
  if (!validation.ok) throw new Error(formatErrors(validation.errors));
  const resolved = resolveTimeline(project.timeline, validation.registry);
  if (resolved.errors.length) throw new Error(formatErrors(resolved.errors));
  const elements = {};
  for (const id of Object.keys(validation.registry)) {
    const def = validation.registry[id];
    if (def.type === 'text') {
      elements[id] = { type: 'text', value: def.value };
    } else {
      const image = { type: 'image', src: def.url };
      if (def.alt !== undefined) image.alt = def.alt;
      elements[id] = image;
    }
  }
  return {
    config: project.config,
    timeline: resolved.timeline,
    elements
  };
}

/**
 * Bootstrap autocontenido que se inyecta en la página ANTES de cargar la
 * escena (page.evaluateOnNewDocument). Debe poder serializarse solo: no usa
 * closures ni variables externas.
 *
 * Expone:
 *   window.__PROJECT__, window.__TIMELINE__ (subtítulos ya resueltos),
 *   window.__ELEMENTS__ (src de imágenes como URL file://).
 *   window.__applyElements() → Promise<{ ok, error? }>; hidrata [data-el] y
 *     espera la carga/decode de las imágenes. Idempotente.
 *   window.__elementsReady = última promesa de __applyElements().
 */
function sceneBootstrap(config, timeline, elements) {
  window.__PROJECT__ = config;
  window.__TIMELINE__ = timeline;
  window.__ELEMENTS__ = elements;

  var NON_TEXT = {
    IMG: 1, INPUT: 1, BR: 1, HR: 1, VIDEO: 1, AUDIO: 1, SOURCE: 1,
    CANVAS: 1, SVG: 1, PICTURE: 1, TRACK: 1, EMBED: 1, OBJECT: 1,
    IFRAME: 1, TEXTAREA: 1, SELECT: 1
  };

  function hydrate() {
    var nodes = document.querySelectorAll('[data-el]');
    var images = [];
    for (var i = 0; i < nodes.length; i++) {
      var node = nodes[i];
      var id = node.getAttribute('data-el');
      var def = Object.prototype.hasOwnProperty.call(elements, id) ? elements[id] : null;
      if (!def) throw new Error('[elements] data-el="' + id + '" no existe en project.json → elements.');
      var tag = node.tagName ? node.tagName.toUpperCase() : '';
      if (def.type === 'text') {
        if (NON_TEXT[tag]) {
          throw new Error('[elements] data-el="' + id + '" es de tipo text y apunta a <' + tag.toLowerCase() + '>; usá un elemento de texto.');
        }
        if (node.children && node.children.length > 0) {
          throw new Error('[elements] data-el="' + id + '" es de tipo text y el elemento tiene hijos HTML; usá un nodo de solo texto.');
        }
        if (node.textContent !== def.value) node.textContent = def.value;
      } else if (def.type === 'image') {
        if (tag !== 'IMG') {
          throw new Error('[elements] data-el="' + id + '" es de tipo image y apunta a <' + tag.toLowerCase() + '>; tiene que ser <img>.');
        }
        if (node.getAttribute('src') !== def.src) node.setAttribute('src', def.src);
        if (def.alt !== undefined && def.alt !== null && node.getAttribute('alt') !== def.alt) {
          node.setAttribute('alt', def.alt);
        }
        images.push({ node: node, id: id });
      } else {
        throw new Error('[elements] data-el="' + id + '" tiene un tipo no soportado: ' + def.type);
      }
    }

    var waits = [];
    for (var j = 0; j < images.length; j++) {
      (function (item) {
        waits.push(new Promise(function (resolve, reject) {
          var img = item.node;
          var fail = function () {
            reject(new Error('[elements] no se pudo cargar la imagen de "' + item.id + '" (' + img.getAttribute('src') + ').'));
          };
          var done = function () {
            if (img.decode) { img.decode().then(resolve, resolve); } else { resolve(); }
          };
          if (img.complete) {
            if (img.naturalWidth > 0) done(); else fail();
            return;
          }
          img.addEventListener('load', done, { once: true });
          img.addEventListener('error', fail, { once: true });
        }));
      })(images[j]);
    }

    return Promise.all(waits).then(function () { return { ok: true }; }, function (err) {
      return { ok: false, error: err && err.message ? err.message : String(err) };
    });
  }

  window.__applyElements = function () {
    var result;
    try {
      result = hydrate();
    } catch (err) {
      result = Promise.resolve({ ok: false, error: err && err.message ? err.message : String(err) });
    }
    window.__elementsReady = result;
    return result;
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () { window.__applyElements(); }, { once: true });
  } else {
    window.__applyElements();
  }
}

/**
 * Inyecta los datos de escena + bootstrap en una page de Puppeteer antes de
 * cargar la escena. Debe llamarse antes de page.goto().
 */
async function attachSceneData(page, project, payload) {
  const data = payload || browserPayload(project);
  await page.evaluateOnNewDocument(sceneBootstrap, data.config, data.timeline, data.elements);
  return data;
}

/**
 * Ejecuta la hidratación de [data-el] y espera las imágenes. Debe llamarse
 * después de page.goto() y antes de capturar o evaluar frames.
 */
async function waitSceneElements(page) {
  const result = await page.evaluate(async () => {
    if (typeof window.__applyElements !== 'function') {
      return { ok: false, error: '[elements] el bootstrap de la escena no se inyectó en la página.' };
    }
    return await window.__applyElements();
  });
  if (!result || !result.ok) {
    throw new Error((result && result.error) || '[elements] no se pudieron hidratar los elementos.');
  }
  return result;
}

module.exports = {
  ID_RE,
  NON_TEXT_TAGS,
  normalizeRelPath,
  validateElements,
  resolveTimeline,
  fingerprintElements,
  formatErrors,
  browserPayload,
  sceneBootstrap,
  attachSceneData,
  waitSceneElements
};
