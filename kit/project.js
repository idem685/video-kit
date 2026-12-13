const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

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
    timeline,
    timelinePath: fs.existsSync(timelinePath) ? timelinePath : null,
    outDir: path.resolve(dir, (config.paths && config.paths.frames) || 'renders/frames'),
    previewDir: path.resolve(dir, (config.paths && config.paths.previews) || 'renders/previews'),
    deliveryDir: path.resolve(dir, (config.paths && config.paths.delivery) || 'renders/entrega'),
    qcDir: path.resolve(dir, (config.paths && config.paths.qc) || 'renders/qc'),
    videoPath: path.resolve(dir, (config.outputs && config.outputs.video) || `renders/entrega/${config.name || 'video'}.mp4`)
  };
}

function hashScene(sceneDir) {
  const hash = crypto.createHash('sha1');
  const walk = dir => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(html|css|js|json|svg|png|jpe?g|webp|gif|mp4|webm|woff2?|ttf|otf)$/i.test(entry.name)) {
        hash.update(path.relative(sceneDir, full));
        hash.update(fs.readFileSync(full));
      }
    }
  };
  walk(sceneDir);
  return hash.digest('hex');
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
  arg,
  flag,
  projectDir,
  loadProject,
  hashScene,
  browserPath,
  findFfmpeg,
  findFfprobe
};
