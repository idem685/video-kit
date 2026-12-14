const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { fingerprintElements } = require('./elements');

const KIT_ROOT = path.resolve(__dirname, '..');

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : fallback;
}

function flag(name, fallback = false) {
  const i = process.argv.indexOf(`--${name}`);
  if (i < 0) return fallback;
  return process.argv[i + 1] === undefined ? true : process.argv[i + 1] !== 'false';
}

function projectDir() {
  return path.resolve(arg('project', process.cwd()));
}

function readJson(file, fallback = null) {
  if (!fs.existsSync(file)) return fallback;
  return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
}

function loadProject(dir = projectDir()) {
  const config = readJson(path.join(dir, 'project.json'));
  if (!config) throw new Error(`No encuentro project.json en ${dir}`);

  const width = config.width || 1080;
  const height = config.height || 1920;
  const fps = config.fps || 30;

  const scenePath = path.resolve(dir, config.scene || 'scene/index.html');
  const timelinePath = config.timeline ? path.resolve(dir, config.timeline) : path.join(dir, 'timeline.json');
  const timeline = readJson(timelinePath, null);

  const duration = config.duration_sec || (timeline && timeline.duration_sec) || 10;
  const frames = config.total_frames || (timeline && timeline.total_frames) || Math.round(duration * fps);

  return {
    dir,
    config,
    width,
    height,
    fps,
    duration,
    frames,
    sceneDir: path.dirname(scenePath),
    scenePath,
    assetsDir: path.join(dir, 'assets'),
    timeline,
    timelinePath: fs.existsSync(timelinePath) ? timelinePath : null,
    outDir: path.resolve(dir, (config.paths && config.paths.frames) || 'renders/frames'),
    previewDir: path.resolve(dir, (config.paths && config.paths.previews) || 'renders/previews'),
    deliveryDir: path.resolve(dir, (config.paths && config.paths.delivery) || 'renders/entrega'),
    qcDir: path.resolve(dir, (config.paths && config.paths.qc) || 'renders/qc'),
    videoPath: path.resolve(dir, (config.outputs && config.outputs.video) || `renders/entrega/${config.name || 'video'}.mp4`)
  };
}

// ---------------------------------------------------------------------------
// Identidad de contenido (O3)
//
// visual_hash: identidad de todo lo que puede cambiar un píxel del resultado
//   (archivos de scene/ y assets/, config visual de project.json, timeline).
// config_hash: identidad de la config COMPLETA de project.json, incluidos los
//   campos no visuales (audio, approval_frames, rutas...). Sirve para saber
//   que algo cambió aunque el render no deba invalidarse.
// render_key: visual_hash + parámetros de captura (scale, formato, calidad,
//   viewport, deviceScaleFactor, fps, renderer). La caché de frames valida
//   render_key, así un draft nunca se reutiliza como master ni viceversa.
//
// Fingerprint por archivo (con su ruta relativa):
//   - < 5 MB: SHA1 del contenido.
//   - >= 5 MB: `size + mtimeMs` (evita releer medios enormes en cada corrida).
//   Limitación conocida: un archivo grande editado conservando tamaño y
//   mtime exactos podría no detectarse; en la práctica cualquier guardado
//   actualiza mtime. Los archivos chicos siempre se hashean por contenido.
// ---------------------------------------------------------------------------

const LARGE_FILE_BYTES = 5 * 1024 * 1024;

function fingerprintFile(full) {
  const stat = fs.statSync(full);
  if (stat.size >= LARGE_FILE_BYTES) return `meta:${stat.size}:${Math.round(stat.mtimeMs)}`;
  return crypto.createHash('sha1').update(fs.readFileSync(full)).digest('hex');
}

function fingerprintDir(rootDir) {
  const hash = crypto.createHash('sha1');
  if (!rootDir || !fs.existsSync(rootDir)) { hash.update('<ausente>'); return hash.digest('hex'); }
  const walk = dir => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile()) {
        hash.update(path.relative(rootDir, full).split(path.sep).join('/'));
        hash.update('|');
        hash.update(fingerprintFile(full));
        hash.update('\n');
      }
    }
  };
  walk(rootDir);
  return hash.digest('hex');
}

// Compatibilidad: nombre histórico usado por versiones anteriores del kit.
function hashScene(sceneDir) {
  return fingerprintDir(sceneDir);
}

// Claves de project.json que el motor de renderizado consume SOLO para
// ubicar salidas o para etapas posteriores (audio/encode/QC): no cambian
// píxeles. Todo lo demás SÍ puede ser leído por una escena vía
// window.__PROJECT__ (el kit inyecta la config completa), así que se incluye.
// Ojo con `name`: la escena starter lo usa como fallback del título
// (`cfg.title || cfg.name`), por eso NO se excluye.
const NON_VISUAL_KEYS = new Set(['audio', 'approval_frames', 'paths', 'outputs', 'tools', 'browser', 'elements']);

function visualConfig(config) {
  const out = {};
  for (const key of Object.keys(config || {}).sort()) {
    if (!NON_VISUAL_KEYS.has(key)) out[key] = config[key];
  }
  return out;
}

// Argumentos de lanzamiento compartidos por render/contact/check-determinism.
// Forman parte del render_key: cambiarlos cambia la captura y debe invalidar.
const BROWSER_ARGS = ['--hide-scrollbars', '--disable-gpu', '--force-color-profile=srgb', '--font-render-hinting=none'];

function rendererId(project) {
  let pcVersion = 'unknown';
  try { pcVersion = require('../node_modules/puppeteer-core/package.json').version; } catch {}
  // Identidad del ejecutable realmente resuelto (config, EDGE_PATH o auto):
  // basename + tamaño + mtime. Detecta un update del navegador en la misma
  // ruta sin lanzar el navegador, y no distingue "auto" de "explícito" si
  // resuelven al mismo archivo. Si no se puede resolver (p. ej. qc en una
  // máquina sin navegador), se degrada a lo configurado sin romper el cálculo.
  // Limitación: la versión exacta de Edge no se incluye (exigiría lanzarlo);
  // tamaño+mtime del binario cambian en cada update, que es el caso realista.
  let browser = 'auto';
  if (project) {
    try {
      const resolved = browserPath(project);
      const stat = fs.statSync(resolved);
      browser = `${path.basename(resolved)}@${stat.size}:${Math.round(stat.mtimeMs)}`;
    } catch {
      const configured = (project.config && project.config.browser && project.config.browser.executablePath) || process.env.EDGE_PATH;
      browser = configured ? path.basename(String(configured)) : 'auto';
    }
  }
  return `puppeteer-core@${pcVersion}|headless=new|args=${BROWSER_ARGS.join(' ')}|browser=${browser}`;
}

function sha1Of(parts) {
  return crypto.createHash('sha1').update(parts.join('|')).digest('hex');
}

// params: { scale, format, quality }
// format: 'png' | 'jpeg' (quality solo afecta a jpeg; para png se ignora).
function computeHashes(project, params = {}) {
  const scale = params.scale !== undefined ? params.scale : 1;
  const format = params.format === 'jpg' ? 'jpeg' : (params.format || 'png');
  const quality = format === 'jpeg' ? (params.quality !== undefined ? params.quality : 95) : null;
  const visualHashParts = [
    fingerprintDir(project.sceneDir),
    fingerprintDir(project.assetsDir),
    JSON.stringify(visualConfig(project.config)),
    JSON.stringify(project.timeline || null)
  ];
  // elements se integra explícitamente (no depende de NON_VISUAL_KEYS):
  // textos, rutas normalizadas, alt y contenido de cada imagen. Si el proyecto
  // no declara elements, no se agrega nada y el hash queda idéntico al anterior.
  const elementsFingerprint = fingerprintElements(project.dir, project.config);
  if (elementsFingerprint) visualHashParts.push(`elements=${elementsFingerprint}`);
  const visualHash = sha1Of(visualHashParts);
  const configHash = sha1Of([JSON.stringify(project.config || {})]);
  const outputWidth = Math.round(project.width * scale);
  const outputHeight = Math.round(project.height * scale);
  const renderKey = sha1Of([
    visualHash,
    `scale=${scale}`,
    `dsf=${scale}`,
    `format=${format}`,
    `quality=${quality}`,
    `viewport=${project.width}x${project.height}`,
    `output=${outputWidth}x${outputHeight}`,
    `fps=${project.fps}`,
    `renderer=${rendererId(project)}`
  ]);
  return { visual_hash: visualHash, config_hash: configHash, render_key: renderKey };
}

// ---------------------------------------------------------------------------
// Telemetría liviana (O1): una línea JSON por ejecución en renders/runs.jsonl
//
// Campos (null cuando no aplican al script):
//   ts, run_id, script, status ('ok'|'error'|'interrupted'), exit_code, error
//   visual_hash, config_hash, render_key
//   frames_total, frames_cached, frames_rendered
//   workers, scale, format
//   wall_ms            tiempo total del proceso del script
//   browser_launch_ms  puppeteer.launch() (render/contact/check-determinism)
//   page_ready_ms      goto + __ready + fonts.ready por página (render: el
//                      máximo entre workers; contact/determinism: la única)
//   eval_ms_median     mediana de evaluate(renderFrame+settle) por frame
//   screenshot_ms_median mediana de screenshot por frame (null si no captura)
//   encode_fps         frames codificados/segundo (solo encode)
//   qc_passes          pasadas de decode/ffprobe ejecutadas (solo qc)
//
// Si la escritura de telemetría falla, se avisa por stderr y NO se reemplaza
// el resultado de la corrida: el error original siempre manda.
// ---------------------------------------------------------------------------

function median(values) {
  if (!values || !values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const value = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  return Math.round(value * 100) / 100;
}

const RUN_FIELDS = ['ts', 'run_id', 'script', 'status', 'exit_code', 'error',
  'visual_hash', 'config_hash', 'render_key', 'frames_total', 'frames_cached',
  'frames_rendered', 'workers', 'scale', 'format', 'wall_ms', 'browser_launch_ms',
  'page_ready_ms', 'eval_ms_median', 'screenshot_ms_median', 'encode_fps', 'qc_passes'];

function startRun(project, script, init = {}) {
  const t0 = performance.now();
  const run = {
    ts: new Date().toISOString(),
    run_id: crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${process.pid}`,
    script,
    status: 'ok',
    exit_code: null,
    error: null,
    visual_hash: null,
    config_hash: null,
    render_key: null,
    frames_total: null,
    frames_cached: null,
    frames_rendered: null,
    workers: null,
    scale: null,
    format: null,
    wall_ms: null,
    browser_launch_ms: null,
    page_ready_ms: null,
    eval_ms_median: null,
    screenshot_ms_median: null,
    encode_fps: null,
    qc_passes: null,
    ...init,
    _project: project,
    _t0: t0,
    _finished: false,
    set(patch = {}) { Object.assign(this, patch); },
    finish(status = 'ok', patch = {}) {
      if (this._finished) return null;
      this._finished = true;
      Object.assign(this, patch);
      this.status = status;
      if (this.exit_code === null || this.exit_code === undefined) {
        this.exit_code = status === 'ok' ? 0 : 1;
      }
      this.wall_ms = Math.round(performance.now() - this._t0);
      const record = {};
      for (const field of RUN_FIELDS) record[field] = this[field] !== undefined ? this[field] : null;
      try {
        const file = path.join(this._project.dir, 'renders', 'runs.jsonl');
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.appendFileSync(file, JSON.stringify(record) + '\n', 'utf8');
      } catch (err) {
        console.error(`Advertencia telemetría: no pude escribir runs.jsonl (${err.message})`);
      }
      return record;
    }
  };
  return run;
}

function resolveExecutable(candidates) {
  for (const candidate of candidates) {
    if (!candidate) continue;
    if (candidate === 'msedge' || candidate === 'chrome') continue;
    if (fs.existsSync(candidate)) return candidate;
  }
  const known = {
    msedge: [
      'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
      'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'
    ],
    chrome: [
      'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
      'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe'
    ]
  };
  for (const candidate of candidates) {
    if (known[candidate]) {
      for (const p of known[candidate]) if (fs.existsSync(p)) return p;
    }
  }
  throw new Error('No encontré Edge/Chrome. Definí browser.executablePath en project.json o la variable EDGE_PATH.');
}

function browserPath(project) {
  const configured = (project.config.browser && project.config.browser.executablePath) || process.env.EDGE_PATH;
  const resolved = configured ? path.resolve(project.dir, configured) : null;
  return resolveExecutable([resolved, 'msedge', 'chrome']);
}

function findFfmpeg(project) {
  const candidates = [
    project && project.config.tools && project.config.tools.ffmpeg
      ? path.resolve(project.dir, project.config.tools.ffmpeg)
      : null,
    process.env.FFMPEG,
    path.join(KIT_ROOT, 'tools', 'ffmpeg.exe'),
    project ? path.join(project.dir, 'tools', 'ffmpeg.exe') : null,
    project ? path.join(project.dir, 'build', 'tools', 'ffmpeg.exe') : null
  ].filter(Boolean);
  for (const c of candidates) if (fs.existsSync(c)) return c;
  return 'ffmpeg';
}

function findFfprobe(project) {
  const ffmpeg = findFfmpeg(project);
  if (ffmpeg !== 'ffmpeg') {
    const probe = ffmpeg.replace(/ffmpeg(\.exe)?$/i, (m) => m.toLowerCase().endsWith('.exe') ? 'ffprobe.exe' : 'ffprobe');
    if (fs.existsSync(probe)) return probe;
  }
  return process.env.FFPROBE || 'ffprobe';
}

module.exports = {
  KIT_ROOT,
  BROWSER_ARGS,
  arg,
  flag,
  projectDir,
  loadProject,
  hashScene,
  fingerprintDir,
  computeHashes,
  rendererId,
  startRun,
  median,
  browserPath,
  findFfmpeg,
  findFfprobe
};
