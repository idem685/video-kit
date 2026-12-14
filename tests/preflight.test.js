/**
 * preflight.js — pruebas de integración en fixtures temporales.
 * Todo se crea en os.tmpdir(); no toca projects/ ni escribe en el repo.
 */
const { test, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const projectLib = require('../kit/project.js');

const ROOT = path.resolve(__dirname, '..');
const PREFLIGHT = path.join(ROOT, 'kit', 'preflight.js');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'videokit-preflight-'));
const FFMPEG = fs.existsSync(path.join(ROOT, 'tools', process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'))
  ? path.join(ROOT, 'tools', process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg')
  : (process.env.FFMPEG || 'ffmpeg');

function runPreflight(projectDir, extra = []) {
  const result = spawnSync(process.execPath, [PREFLIGHT, '--project', projectDir, ...extra], {
    encoding: 'utf8',
    cwd: ROOT
  });
  return {
    status: result.status,
    stdout: result.stdout || '',
    stderr: result.stderr || '',
    output: `${result.stdout || ''}${result.stderr || ''}`
  };
}

function runPreflightJson(projectDir, extra = []) {
  const result = runPreflight(projectDir, ['--json', ...extra]);
  let json = null;
  try {
    json = JSON.parse(result.stdout);
  } catch {
    json = null;
  }
  return { ...result, json };
}

function makePng(file, color, size = '540x960') {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const result = spawnSync(FFMPEG, [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', `color=c=${color}:s=${size}`,
    '-frames:v', '1', file
  ], { encoding: 'utf8' });
  assert.strictEqual(result.status, 0, result.stderr || 'ffmpeg png falló');
}

function makePatternWav(file, segments) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const args = ['-hide_banner', '-loglevel', 'error', '-y'];
  const filters = [];
  const labels = [];
  segments.forEach((segment, index) => {
    if (segment.type === 'tone') {
      args.push('-f', 'lavfi', '-i', `sine=frequency=440:sample_rate=48000:duration=${segment.duration}`);
    } else {
      args.push('-f', 'lavfi', '-i', `anullsrc=channel_layout=stereo:sample_rate=48000:d=${segment.duration}`);
    }
    filters.push(`[${index}:a]aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo[a${index}]`);
    labels.push(`[a${index}]`);
  });
  const filter = `${filters.join(';')};${labels.join('')}concat=n=${segments.length}:v=0:a=1[out]`;
  args.push('-filter_complex', filter, '-map', '[out]', '-c:a', 'pcm_s16le', file);
  const result = spawnSync(FFMPEG, args, { encoding: 'utf8' });
  assert.strictEqual(result.status, 0, result.stderr || 'ffmpeg wav falló');
}

function writeProject(dir, { elements, contentLines, mix = '', timeline = {}, projectMd } = {}) {
  for (const sub of ['scene', 'assets/photos', 'assets/fonts', 'candidates', 'audio/sources', 'audio/mixes', 'renders/frames', 'renders/previews', 'renders/entrega', 'renders/qc']) {
    fs.mkdirSync(path.join(dir, sub), { recursive: true });
  }
  const config = {
    name: path.basename(dir),
    title: 'Fixture Preflight',
    width: 1080,
    height: 1920,
    fps: 30,
    duration_sec: 2,
    total_frames: 60,
    accent: '#E11D2E',
    scene: 'scene/index.html',
    timeline: 'timeline.json',
    elements: elements || {
      main_title: { type: 'text', value: 'TITULO' },
      foto: { type: 'image', src: 'assets/photos/foto.png', alt: 'Foto' }
    },
    content: {
      kicker: 'Kicker',
      subtitle: 'Subtítulo',
      lines: contentLines || ['Línea uno', 'Línea dos', 'Línea tres'],
      closeKicker: '',
      close: 'FIN',
      disclaimer: ''
    },
    approval_frames: [
      { name: 'inicio', frame: 0 },
      { name: 'medio', frame: 30 },
      { name: 'cierre', frame: 59 }
    ],
    paths: {
      frames: 'renders/frames',
      previews: 'renders/previews',
      delivery: 'renders/entrega',
      qc: 'renders/qc'
    },
    outputs: { video: 'renders/entrega/fixture.mp4' },
    audio: { mix },
    tools: {}
  };
  fs.writeFileSync(path.join(dir, 'project.json'), JSON.stringify(config, null, 2) + '\n');
  fs.writeFileSync(path.join(dir, 'scene', 'index.html'), `<!DOCTYPE html>
<html lang="es"><head><meta charset="utf-8"><style>
@font-face{font-family:Demo;src:url('../assets/fonts/demo.ttf')}
</style></head>
<body><div id="stage">
<h1 data-el="main_title"></h1>
<img data-el="foto" alt="">
<img src="../assets/photos/extra.png" alt="">
</div><script>window.renderFrame=function(){};window.__ready=true;</script></body></html>
`);
  fs.writeFileSync(path.join(dir, 'timeline.json'), JSON.stringify({
    version: 'v1',
    fps: 30,
    duration_sec: 2,
    total_frames: 60,
    source_audio: { file: 'audio/sources/voz.wav', duration_sec: 2, sample_rate: 48000, channels: 2 },
    acts: [{ id: 'act1', start: 0, end: 60 }],
    shots: [{ id: 's01', act: 'act1', start: 0, end: 60 }],
    subtitles: [{ start: 0, end: 30, lines: [{ el: 'main_title' }, 'uno'] }],
    cues: [{ id: 'c1', frame: 15, sec: 0.5 }],
    ...timeline
  }, null, 2) + '\n');
  if (projectMd !== null) {
    fs.writeFileSync(path.join(dir, 'PROJECT.md'), projectMd || '# PROJECT — Fixture\n\n## Decisiones\n\n- Dirección de arte definida.\n- Próximo paso: revisar contact.\n');
  }
  makePng(path.join(dir, 'assets', 'photos', 'foto.png'), '0xCC2222');
  makePng(path.join(dir, 'assets', 'photos', 'extra.png'), '0x2244CC');
  const font = path.join(dir, 'assets', 'fonts', 'demo.ttf');
  fs.writeFileSync(font, Buffer.from('fake-font-bytes'));
  makePatternWav(path.join(dir, 'audio', 'sources', 'voz.wav'), [
    { type: 'tone', duration: 0.4 },
    { type: 'silence', duration: 0.3 },
    { type: 'tone', duration: 0.4 },
    { type: 'silence', duration: 0.6 },
    { type: 'tone', duration: 0.3 }
  ]);
  makePatternWav(path.join(dir, 'audio', 'mixes', 'mezcla.wav'), [
    { type: 'tone', duration: 1.0 },
    { type: 'silence', duration: 0.2 },
    { type: 'tone', duration: 0.8 }
  ]);
  return dir;
}

function snapshotTree(root) {
  const result = {};
  const walk = dir => {
    const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      const rel = path.relative(root, full).split(path.sep).join('/');
      const stat = fs.statSync(full);
      if (entry.isDirectory()) {
        result[rel] = { type: 'dir', mtimeMs: stat.mtimeMs };
        walk(full);
      } else if (entry.isFile()) {
        result[rel] = {
          type: 'file',
          size: stat.size,
          mtimeMs: stat.mtimeMs,
          sha1: crypto.createHash('sha1').update(fs.readFileSync(full)).digest('hex')
        };
      }
    }
  };
  walk(root);
  return result;
}

after(() => fs.rmSync(TMP, { recursive: true, force: true }));

const validDir = writeProject(path.join(TMP, 'valid'), { mix: 'audio/mixes/mezcla.wav' });

test('proyecto válido: exit 0, JSON schema, inventario, audio delegado y solo lectura', () => {
  const before = snapshotTree(validDir);
  const result = runPreflightJson(validDir);
  assert.strictEqual(result.status, 0, result.output);
  assert.ok(result.json, result.stdout);
  const report = result.json;
  assert.strictEqual(report.schema_version, 1);
  assert.strictEqual(report.tool, 'preflight');
  assert.strictEqual(report.summary.blocking, 0);
  assert.strictEqual(report.project.name, 'valid');
  assert.strictEqual(report.project.fps, 30);
  assert.strictEqual(report.project.total_frames, 60);

  const paths = report.assets.inventory.map(entry => entry.path);
  assert.ok(paths.includes('assets/photos/foto.png'));
  assert.ok(paths.includes('assets/photos/extra.png'));
  assert.ok(paths.includes('assets/fonts/demo.ttf'));
  const foto = report.assets.inventory.find(entry => entry.path === 'assets/photos/foto.png');
  assert.strictEqual(foto.source_root, 'assets');
  assert.strictEqual(foto.kind, 'image');
  assert.strictEqual(foto.format, 'png');
  assert.strictEqual(foto.width, 540);
  assert.strictEqual(foto.height, 960);
  assert.match(foto.sha1, /^[0-9a-f]{40}$/);
  assert.ok(foto.referenced_by.includes('elements:foto'));
  const extra = report.assets.inventory.find(entry => entry.path === 'assets/photos/extra.png');
  assert.ok(extra.referenced_by.includes('scene:scene/index.html'));
  const font = report.assets.inventory.find(entry => entry.path === 'assets/fonts/demo.ttf');
  assert.strictEqual(font.kind, 'font');
  assert.ok(font.referenced_by.includes('scene:scene/index.html'));
  assert.deepStrictEqual(report.assets.unreferenced, []);
  assert.deepStrictEqual(report.assets.missing, []);

  assert.strictEqual(report.audio.mix.exists, true);
  assert.strictEqual(report.audio.mix.checked, true);
  assert.strictEqual(report.audio.mix.duration_ok, true);
  assert.strictEqual(report.audio.mix.loudness_measured_by_preflight, false);
  assert.strictEqual(report.audio.source.exists, true);
  assert.strictEqual(report.audio.source.checked, true);
  const analysis = report.audio.source.analysis;
  assert.strictEqual(analysis.approximate, true);
  assert.strictEqual(analysis.editorial, false);
  assert.strictEqual(analysis.voice_segments_approx.approximate, true);
  assert.strictEqual(analysis.voice_segments_approx.editorial, false);
  assert.strictEqual(analysis.silence_analysis.silences.length, 2);
  assert.strictEqual(analysis.silence_analysis.silences[0].classification, 'short');
  assert.strictEqual(analysis.silence_analysis.silences[1].classification, 'long');
  assert.ok(report.not_verifiable.some(item => item.id === 'assets.identity'));
  assert.ok(report.not_verifiable.some(item => item.id === 'assets.rights'));
  assert.ok(report.not_verifiable.some(item => item.id === 'visual.quality'));

  const afterSnap = snapshotTree(validDir);
  assert.deepStrictEqual(afterSnap, before, 'preflight no debe escribir ni modificar archivos del proyecto');
  assert.strictEqual(fs.existsSync(path.join(validDir, 'renders', 'runs.jsonl')), false);
});

test('salida humana: compacta entre 10 y 25 líneas', () => {
  const result = runPreflight(validDir);
  assert.strictEqual(result.status, 0, result.output);
  const lines = result.stdout.trim().split(/\r?\n/);
  assert.ok(lines.length >= 10 && lines.length <= 25, `líneas: ${lines.length}\n${result.stdout}`);
  assert.match(result.stdout, /Preflight — valid/);
  assert.match(result.stdout, /voice_segments_approx approximate=true editorial=false/);
});

test('faltantes bloqueantes: imagen de element y audio.mix inexistentes dan exit 1', () => {
  const dir = writeProject(path.join(TMP, 'missing'), { mix: 'audio/mixes/no-existe.wav' });
  const cfgPath = path.join(dir, 'project.json');
  const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
  cfg.elements.foto.src = 'assets/photos/no-existe.png';
  fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
  // La mezcla configurada no existe (writeProject creó mezcla.wav, no no-existe.wav).
  fs.rmSync(path.join(dir, 'assets', 'photos', 'foto.png'));

  const result = runPreflightJson(dir);
  assert.strictEqual(result.status, 1, result.output);
  const report = result.json;
  assert.ok(report.summary.blocking >= 2, JSON.stringify(report.checks));
  assert.ok(report.checks.some(check => check.severity === 'blocking' && check.area === 'elements'));
  assert.ok(report.checks.some(check => check.severity === 'blocking' && check.area === 'audio' && check.code === 'mix_missing'));
  assert.ok(report.assets.missing.some(item => item.where === 'elements.foto'));
  assert.ok(report.assets.missing.some(item => item.where === 'project.audio.mix'));
});

test('duplicados por SHA1 y --no-hash', () => {
  const dir = writeProject(path.join(TMP, 'duplicates'), { mix: '' });
  fs.copyFileSync(path.join(dir, 'assets', 'photos', 'foto.png'), path.join(dir, 'assets', 'photos', 'foto-copia.png'));
  const result = runPreflightJson(dir);
  assert.strictEqual(result.status, 0, result.output);
  const group = result.json.assets.duplicates.find(item => item.files.includes('assets/photos/foto.png'));
  assert.ok(group, JSON.stringify(result.json.assets.duplicates));
  assert.ok(group.files.includes('assets/photos/foto-copia.png'));
  assert.match(group.sha1, /^[0-9a-f]{40}$/);
  assert.ok(result.json.checks.some(check => check.code === 'duplicates' && check.severity === 'warning'));

  const noHash = runPreflightJson(dir, ['--no-hash']);
  assert.strictEqual(noHash.status, 0, noHash.output);
  assert.deepStrictEqual(noHash.json.assets.duplicates, []);
  assert.ok(noHash.json.assets.inventory.every(entry => entry.sha1 === null && entry.hash_skipped === true));
});

test('candidates/ se escanea sin alterar visual_hash', () => {
  const dir = writeProject(path.join(TMP, 'candidates'), { mix: '' });
  const projectBefore = projectLib.loadProject(dir);
  const hashBefore = projectLib.computeHashes(projectBefore, {}).visual_hash;
  fs.copyFileSync(path.join(dir, 'assets', 'photos', 'foto.png'), path.join(dir, 'candidates', 'opcion.png'));
  const projectWithCandidate = projectLib.loadProject(dir);
  const hashWithCandidate = projectLib.computeHashes(projectWithCandidate, {}).visual_hash;
  assert.strictEqual(hashWithCandidate, hashBefore, 'un archivo en candidates/ no debe cambiar visual_hash');

  const result = runPreflightJson(dir);
  assert.strictEqual(result.status, 0, result.output);
  const candidate = result.json.assets.inventory.find(entry => entry.path === 'candidates/opcion.png');
  assert.ok(candidate, JSON.stringify(result.json.assets.inventory));
  assert.strictEqual(candidate.source_root, 'candidates');
  assert.ok(result.json.assets.duplicates.some(group => group.files.includes('candidates/opcion.png')));
  const hashAfter = projectLib.computeHashes(projectLib.loadProject(dir), {}).visual_hash;
  assert.strictEqual(hashAfter, hashBefore, 'preflight no debe alterar visual_hash');
});

test('placeholders del starter en content.lines y PROJECT.md son warning, no blocking', () => {
  const dir = writeProject(path.join(TMP, 'placeholders'), {
    mix: '',
    contentLines: ['Primera línea de contenido', 'Segunda línea de contenido', 'Tercera línea de contenido'],
    projectMd: '# PROJECT — Placeholder\n\n**Pieza / objetivo:** ...\n\n- ...\n\n| 00:00–2 s | 0–59 | Apertura / completar |\n'
  });
  const result = runPreflightJson(dir);
  assert.strictEqual(result.status, 0, result.output);
  assert.strictEqual(result.json.summary.blocking, 0);
  assert.ok(result.json.checks.some(check => check.code === 'placeholder_content_lines' && check.severity === 'warning'));
  assert.ok(result.json.checks.some(check => check.code === 'placeholder_project_md' && check.severity === 'warning'));
});

test('análisis de locución delegado propaga warnings de audio-analysis', () => {
  const dir = writeProject(path.join(TMP, 'audio-warning'), { mix: '' });
  makePatternWav(path.join(dir, 'audio', 'sources', 'voz.wav'), [{ type: 'tone', duration: 4 }]);
  const result = runPreflightJson(dir);
  assert.strictEqual(result.status, 0, result.output);
  const source = result.json.audio.source;
  assert.strictEqual(source.exists, true);
  assert.strictEqual(source.checked, true);
  assert.ok(source.analysis.warnings.some(warning => warning.code === 'no_silences_detected'));
  assert.ok(result.json.checks.some(check => check.severity === 'warning' && check.area === 'audio' && check.code === 'source_no_silences_detected'));
  assert.strictEqual(source.analysis.voice_segments_approx.approximate, true);
  assert.strictEqual(source.analysis.voice_segments_approx.editorial, false);
});

test('assets-manifest.json opcional: tolerante, pending_human, nunca bloqueante', () => {
  const dir = writeProject(path.join(TMP, 'manifest'), { mix: '' });
  const manifestPath = path.join(dir, 'assets-manifest.json');
  fs.writeFileSync(manifestPath, JSON.stringify({
    version: 1,
    assets: [
      { id: 'IMG_FOTO', file: 'assets/photos/foto.png', kind: 'image', role: 'photo', status: 'assigned', verified: false, source: '', license: '' },
      { id: 'IMG_EXTRA', file: 'assets/photos/extra.png', kind: 'image', role: 'photo', status: 'assigned', verified: true, source: 'Fuente', license: 'CC0', appearances: [{ shot: 's01' }] },
      { id: 'IMG_CAND', kind: 'image', status: 'candidate', verified: false },
      { id: 'IMG_BAD', file: 'assets/photos/no-existe.png', status: 'assigned', verified: 'si' }
    ]
  }, null, 2));
  const withManifest = runPreflightJson(dir);
  assert.strictEqual(withManifest.status, 0, withManifest.output);
  assert.strictEqual(withManifest.json.summary.blocking, 0);
  assert.ok(withManifest.json.pending_human.some(item => item.id === 'assets_manifest.IMG_FOTO'));
  assert.ok(!withManifest.json.pending_human.some(item => item.id === 'assets_manifest.IMG_EXTRA'));
  assert.ok(!withManifest.json.pending_human.some(item => item.id === 'assets_manifest.IMG_CAND'));
  assert.ok(withManifest.json.pending_human.some(item => item.id === 'assets_manifest.IMG_BAD'));
  assert.ok(withManifest.json.checks.some(check => check.area === 'assets_manifest' && check.code === 'field_invalid' && check.severity === 'warning'));
  assert.ok(withManifest.json.checks.some(check => check.area === 'assets_manifest' && check.code === 'file_missing' && check.severity === 'warning'));

  fs.writeFileSync(manifestPath, '{ json inválido');
  const invalid = runPreflightJson(dir);
  assert.strictEqual(invalid.status, 0, invalid.output);
  assert.strictEqual(invalid.json.summary.blocking, 0);
  assert.ok(invalid.json.checks.some(check => check.code === 'invalid' && check.area === 'assets_manifest' && check.severity === 'warning'));
});

test('errores de argumentos y proyecto inválido: exit 1, stderr y stdout vacío con --json', () => {
  // Sin --project: error de uso por stderr, sin JSON.
  const noProject = spawnSync(process.execPath, [PREFLIGHT, '--json'], { encoding: 'utf8', cwd: ROOT });
  assert.strictEqual(noProject.status, 1);
  assert.strictEqual(noProject.stdout, '');
  assert.match(noProject.stderr, /Uso: node kit\/preflight\.js --project/);

  // Argumento numérico inválido con proyecto válido.
  const badArg = spawnSync(process.execPath, [PREFLIGHT, '--project', validDir, '--json', '--max-hash-bytes', 'abc'], {
    encoding: 'utf8',
    cwd: ROOT
  });
  assert.strictEqual(badArg.status, 1);
  assert.strictEqual(badArg.stdout, '');
  assert.match(badArg.stderr, /Argumento inválido --max-hash-bytes: abc/);

  // Directorio sin project.json.
  const missingDir = path.join(TMP, 'no-existe-proyecto');
  const missing = spawnSync(process.execPath, [PREFLIGHT, '--project', missingDir, '--json'], {
    encoding: 'utf8',
    cwd: ROOT
  });
  assert.strictEqual(missing.status, 1);
  assert.strictEqual(missing.stdout, '');
  assert.match(missing.stderr, /No encuentro project\.json/);

  // project.json inválido (JSON roto).
  const corruptDir = path.join(TMP, 'project-json-invalido');
  fs.mkdirSync(corruptDir, { recursive: true });
  fs.writeFileSync(path.join(corruptDir, 'project.json'), '{ json roto');
  const corrupt = spawnSync(process.execPath, [PREFLIGHT, '--project', corruptDir, '--json'], {
    encoding: 'utf8',
    cwd: ROOT
  });
  assert.strictEqual(corrupt.status, 1);
  assert.strictEqual(corrupt.stdout, '');
  assert.ok(corrupt.stderr.trim().length > 0);
});

test('--no-audio omite efectivamente el análisis de audio y lo refleja como skipped', () => {
  const dir = writeProject(path.join(TMP, 'no-audio'), { mix: 'audio/mixes/mezcla.wav' });
  // Fuente larga sin silencios: sin --no-audio debe generar warning de análisis.
  makePatternWav(path.join(dir, 'audio', 'sources', 'voz.wav'), [{ type: 'tone', duration: 4 }]);

  const analyzed = runPreflightJson(dir);
  assert.strictEqual(analyzed.status, 0, analyzed.output);
  assert.strictEqual(analyzed.json.audio.source.checked, true);
  assert.ok(analyzed.json.audio.source.analysis);
  assert.ok(analyzed.json.checks.some(check => check.area === 'audio' && check.code === 'source_no_silences_detected'));

  const skipped = runPreflightJson(dir, ['--no-audio']);
  assert.strictEqual(skipped.status, 0, skipped.output);
  assert.strictEqual(skipped.json.audio.mix.exists, true);
  assert.strictEqual(skipped.json.audio.mix.checked, false);
  assert.strictEqual(skipped.json.audio.mix.skipped, true);
  assert.ok(!Object.prototype.hasOwnProperty.call(skipped.json.audio.mix, 'probe'));
  assert.strictEqual(skipped.json.audio.source.exists, true);
  assert.strictEqual(skipped.json.audio.source.checked, false);
  assert.strictEqual(skipped.json.audio.source.skipped, true);
  assert.strictEqual(skipped.json.audio.source.analysis, undefined);
  assert.deepStrictEqual(skipped.json.audio.warnings, []);
  assert.ok(!skipped.json.checks.some(check => check.area === 'audio'));
});

test('--assets-only inventaría assets y omite validaciones de proyecto, elements, timeline y audio', () => {
  const dir = writeProject(path.join(TMP, 'assets-only'), {
    mix: 'audio/mixes/no-existe.wav',
    contentLines: ['Primera línea de contenido', 'Segunda línea de contenido', 'Tercera línea de contenido'],
    timeline: {
      acts: [
        { id: 'a1', start: 0, end: 40 },
        { id: 'a2', start: 30, end: 60 }
      ]
    }
  });
  const cfgPath = path.join(dir, 'project.json');
  const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
  cfg.elements.foto.src = 'assets/photos/foto-missing.png';
  fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2) + '\n');

  const full = runPreflightJson(dir);
  assert.strictEqual(full.status, 1, full.output);
  assert.ok(full.json.checks.some(check => check.area === 'elements' && check.severity === 'blocking'));
  assert.ok(full.json.checks.some(check => check.area === 'timeline' && check.code === 'timeline.acts.overlap'));
  assert.ok(full.json.checks.some(check => check.area === 'audio' && check.code === 'mix_missing'));
  assert.ok(full.json.checks.some(check => check.code === 'placeholder_content_lines'));

  const assetsOnly = runPreflightJson(dir, ['--assets-only']);
  assert.strictEqual(assetsOnly.status, 0, assetsOnly.output);
  assert.strictEqual(assetsOnly.json.summary.blocking, 0);
  assert.ok(assetsOnly.json.assets.inventory.length >= 2);
  assert.ok(assetsOnly.json.assets.inventory.some(entry => entry.path === 'assets/photos/extra.png'));
  assert.ok(!assetsOnly.json.checks.some(check => ['elements', 'timeline', 'audio'].includes(check.area)));
  assert.ok(!assetsOnly.json.checks.some(check => check.code === 'placeholder_content_lines'));
  assert.strictEqual(assetsOnly.json.audio.mix, null);
  assert.strictEqual(assetsOnly.json.audio.source, null);
});

test('--max-hash-bytes omite el hash de archivos por encima del límite y lo informa', () => {
  const result = runPreflightJson(validDir, ['--max-hash-bytes', '100']);
  assert.strictEqual(result.status, 0, result.output);
  const foto = result.json.assets.inventory.find(entry => entry.path === 'assets/photos/foto.png');
  assert.ok(foto.bytes > 100);
  assert.strictEqual(foto.sha1, null);
  assert.strictEqual(foto.hash_skipped, true);
  assert.ok(result.json.checks.some(check => check.area === 'assets' && check.code === 'hash_skipped' && check.severity === 'info'));
  assert.deepStrictEqual(result.json.assets.duplicates, []);
});

test('imagen corrupta y archivo vacío se clasifican como unsupported con warning no bloqueante', () => {
  const dir = writeProject(path.join(TMP, 'unsupported'), { mix: '' });
  fs.writeFileSync(path.join(dir, 'assets', 'photos', 'corrupta.png'), Buffer.from('no-es-un-png'));
  fs.writeFileSync(path.join(dir, 'assets', 'photos', 'vacia.png'), Buffer.alloc(0));
  const result = runPreflightJson(dir);
  assert.strictEqual(result.status, 0, result.output);
  assert.strictEqual(result.json.summary.blocking, 0);
  const unsupportedPaths = result.json.assets.unsupported.map(item => item.path);
  assert.ok(unsupportedPaths.includes('assets/photos/corrupta.png'));
  assert.ok(unsupportedPaths.includes('assets/photos/vacia.png'));
  const corrupta = result.json.assets.inventory.find(entry => entry.path === 'assets/photos/corrupta.png');
  assert.strictEqual(corrupta.kind, 'image');
  assert.strictEqual(corrupta.format, 'png');
  assert.strictEqual(corrupta.width, null);
  assert.strictEqual(corrupta.height, null);
  assert.ok(result.json.checks.some(check => check.area === 'assets' && check.code === 'unsupported' && check.severity === 'warning'));
});

test('referencias estáticas rotas de escena se informan como faltantes con warning', () => {
  const dir = writeProject(path.join(TMP, 'broken-scene-ref'), { mix: '' });
  fs.appendFileSync(
    path.join(dir, 'scene', 'index.html'),
    '\n<img src="../assets/photos/rota.png" alt="">\n'
  );
  const result = runPreflightJson(dir);
  assert.strictEqual(result.status, 0, result.output);
  assert.strictEqual(result.json.summary.blocking, 0);
  assert.ok(result.json.checks.some(check => check.area === 'assets' && check.code === 'missing_scene_refs' && check.severity === 'warning'));
  const missing = result.json.assets.missing.find(item => item.where === 'scene:scene/index.html' && item.src === '../assets/photos/rota.png');
  assert.ok(missing, JSON.stringify(result.json.assets.missing));
  assert.strictEqual(missing.resolved, 'assets/photos/rota.png');
});

test('assets-manifest.json con estructura inválida es warning no bloqueante', () => {
  const dir = writeProject(path.join(TMP, 'manifest-structure'), { mix: '' });
  const manifestPath = path.join(dir, 'assets-manifest.json');

  fs.writeFileSync(manifestPath, JSON.stringify({ version: 1, assets: 'no-es-un-array' }));
  const badTop = runPreflightJson(dir);
  assert.strictEqual(badTop.status, 0, badTop.output);
  assert.strictEqual(badTop.json.summary.blocking, 0);
  assert.ok(badTop.json.checks.some(check => check.area === 'assets_manifest' && check.code === 'invalid_structure' && check.severity === 'warning'));

  fs.writeFileSync(manifestPath, JSON.stringify({ version: 1, assets: [null] }));
  const badItem = runPreflightJson(dir);
  assert.strictEqual(badItem.status, 0, badItem.output);
  assert.strictEqual(badItem.json.summary.blocking, 0);
  assert.ok(badItem.json.checks.some(check => check.area === 'assets_manifest' && check.code === 'item_invalid' && check.severity === 'warning'));
  assert.deepStrictEqual(badItem.json.pending_human, []);
});

test('timeline.source_audio.file inexistente se informa como warning y faltante', () => {
  const dir = writeProject(path.join(TMP, 'source-missing'), {
    mix: '',
    timeline: { source_audio: { file: 'audio/sources/no-existe.wav' } }
  });
  const result = runPreflightJson(dir);
  assert.strictEqual(result.status, 0, result.output);
  assert.strictEqual(result.json.summary.blocking, 0);
  assert.strictEqual(result.json.audio.source.exists, false);
  assert.strictEqual(result.json.audio.source.checked, false);
  assert.strictEqual(result.json.audio.source.analysis, undefined);
  assert.ok(result.json.checks.some(check => check.area === 'audio' && check.code === 'source_missing' && check.severity === 'warning'));
  assert.ok(result.json.assets.missing.some(item => item.where === 'timeline.source_audio.file' && item.src === 'audio/sources/no-existe.wav'));
});

test('audio.mix con duración incorrecta es blocking (tolerancia ±0.05 s)', () => {
  const dir = writeProject(path.join(TMP, 'mix-duration-mismatch'), { mix: 'audio/mixes/mezcla.wav' });
  makePatternWav(path.join(dir, 'audio', 'mixes', 'mezcla.wav'), [{ type: 'tone', duration: 1 }]);
  const result = runPreflightJson(dir);
  assert.strictEqual(result.status, 1, result.output);
  assert.ok(result.json.summary.blocking >= 1);
  assert.strictEqual(result.json.audio.mix.exists, true);
  assert.strictEqual(result.json.audio.mix.checked, true);
  assert.strictEqual(result.json.audio.mix.duration_ok, false);
  assert.ok(result.json.checks.some(check => check.area === 'audio' && check.code === 'mix_duration_mismatch' && check.severity === 'blocking'));
});

test('solo lectura también con fixture bloqueado: árbol idéntico antes y después', () => {
  const dir = writeProject(path.join(TMP, 'blocked-readonly'), { mix: 'audio/mixes/no-existe.wav' });
  const before = snapshotTree(dir);
  const result = runPreflightJson(dir);
  assert.strictEqual(result.status, 1, result.output);
  assert.ok(result.json.summary.blocking >= 1);
  const afterSnap = snapshotTree(dir);
  assert.deepStrictEqual(afterSnap, before, 'preflight bloqueado no debe escribir ni modificar archivos');
  assert.strictEqual(fs.existsSync(path.join(dir, 'renders', 'runs.jsonl')), false);
});
