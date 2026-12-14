/**
 * contact.js — integración de selección automática, hoja etiquetada, gates y
 * staging seguro. Fixtures sintéticos en os.tmpdir(); no usa projects/.
 */
const { test, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const CONTACT = path.join(ROOT, 'kit', 'contact.js');
const APPROVE = path.join(ROOT, 'kit', 'approve.js');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'videokit-contact-auto-'));

function runScript(script, args) {
  const result = spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', cwd: ROOT });
  return {
    status: result.status,
    stdout: result.stdout || '',
    stderr: result.stderr || '',
    output: `${result.stdout || ''}${result.stderr || ''}`
  };
}

function sha1File(file) {
  return crypto.createHash('sha1').update(fs.readFileSync(file)).digest('hex');
}

function makeSceneHtml({ throwAtFrame = null } = {}) {
  const throwLine = throwAtFrame === null ? '' : `if(n===${throwAtFrame}) throw new Error('fallo simulado en renderFrame');`;
  return `<!DOCTYPE html>
<html lang="es"><head><meta charset="utf-8"><style>
html,body{margin:0;padding:0;width:100vw;height:100vh;overflow:hidden;background:#141414;color:#f2f2f2;font:10vmin/1 Arial,sans-serif}
#stage{display:flex;align-items:center;justify-content:center;width:100vw;height:100vh}
</style></head><body><div id="stage"></div><script>
(function(){
  var total=(window.__PROJECT__ && window.__PROJECT__.total_frames) || 30;
  var stage=document.getElementById('stage');
  window.renderFrame=function(n){
    ${throwLine}
    var f=Math.max(0,Math.min(total-1,Number(n)||0));
    stage.textContent='F'+f;
    stage.style.background=(f%2===0)?'#1d3b5a':'#5a1d3b';
  };
  window.renderFrame(0);
  window.__ready=true;
})();
</script></body></html>`;
}

function createFixture(name, { approvalFrames = 'auto' } = {}) {
  const dir = path.join(TMP, name);
  for (const sub of ['scene', 'assets', 'candidates', 'renders/previews', 'renders/entrega', 'renders/qc']) {
    fs.mkdirSync(path.join(dir, sub), { recursive: true });
  }
  fs.writeFileSync(path.join(dir, 'scene', 'index.html'), makeSceneHtml());
  const config = {
    name,
    title: 'Contact Auto',
    width: 320,
    height: 180,
    fps: 30,
    duration_sec: 1,
    total_frames: 30,
    accent: '#E11D2E',
    scene: 'scene/index.html',
    timeline: 'timeline.json',
    elements: {},
    content: { lines: ['a', 'b', 'c'] },
    approval_frames: approvalFrames,
    paths: {
      frames: 'renders/frames',
      previews: 'renders/previews',
      delivery: 'renders/entrega',
      qc: 'renders/qc'
    },
    outputs: { video: `renders/entrega/${name}.mp4` },
    audio: { mix: '' },
    tools: {}
  };
  fs.writeFileSync(path.join(dir, 'project.json'), JSON.stringify(config, null, 2) + '\n');
  fs.writeFileSync(path.join(dir, 'timeline.json'), JSON.stringify({
    version: 'v1',
    fps: 30,
    duration_sec: 1,
    total_frames: 30,
    acts: [{ id: 'act1', start: 0, end: 30 }],
    shots: [
      { id: 's01', act: 'act1', label: 'Apertura', start: 0, end: 15 },
      { id: 's02', act: 'act1', label: 'Cierre', start: 15, end: 30 }
    ],
    subtitles: [{ start: 0, end: 15, lines: ['uno'] }],
    cues: []
  }, null, 2) + '\n');
  return dir;
}

function plansDir(dir) {
  return path.join(dir, 'renders', 'previews', 'plans');
}

function readManifest(dir) {
  return JSON.parse(fs.readFileSync(path.join(plansDir(dir), '.contact_manifest.json'), 'utf8'));
}

function writeManifest(dir, manifest) {
  fs.writeFileSync(path.join(plansDir(dir), '.contact_manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
}

function snapshotArtifacts(dir) {
  const root = plansDir(dir);
  const snapshot = {};
  for (const name of fs.readdirSync(root).sort()) {
    const full = path.join(root, name);
    if (fs.statSync(full).isFile()) {
      snapshot[name] = sha1File(full);
    } else {
      snapshot[name] = 'dir';
    }
  }
  return snapshot;
}

after(() => fs.rmSync(TMP, { recursive: true, force: true }));

test('contact auto: planes base, hoja etiquetada, manifiesto y aprobación', () => {
  const dir = createFixture('auto-basic');
  const result = runScript(CONTACT, ['--project', dir]);
  assert.strictEqual(result.status, 0, result.output);
  assert.match(result.stdout, /Selección automática \(auto-1\)/);
  assert.match(result.stdout, /--frames/);

  const manifest = readManifest(dir);
  assert.strictEqual(manifest.selection_source, 'auto');
  assert.strictEqual(manifest.selector_version, 'auto-1');
  assert.strictEqual(manifest.max_auto_plans, 12);
  assert.deepStrictEqual(manifest.plans.map(plan => [plan.name, plan.frame, plan.reason, plan.shot_id, plan.act_id, plan.label]), [
    ['s01', 7, 'segment_midpoint', 's01', 'act1', 'Apertura'],
    ['s02', 22, 'segment_midpoint', 's02', 'act1', 'Cierre']
  ]);
  assert.ok(manifest.sheet && manifest.sheet.file === 'plan_contact_sheet.png');
  const sheet = path.join(plansDir(dir), 'plan_contact_sheet.png');
  assert.ok(fs.existsSync(sheet) && fs.statSync(sheet).size > 0);
  for (const plan of manifest.plans) {
    const file = path.join(plansDir(dir), plan.file);
    assert.ok(fs.existsSync(file) && fs.statSync(file).size > 0);
    assert.strictEqual(sha1File(file), plan.sha1);
  }
  assert.ok(!fs.readdirSync(plansDir(dir)).some(name => name.startsWith('.staging-')));

  const approve = runScript(APPROVE, ['--project', dir, '--stage', 'contact']);
  assert.strictEqual(approve.status, 0, approve.output);
  const check = runScript(APPROVE, ['--project', dir, '--stage', 'contact', '--check']);
  assert.strictEqual(check.status, 0, check.output);
});

test('approval detecta cambios de modo/estructura/versión en contact auto', () => {
  const dir = createFixture('auto-gates');
  assert.strictEqual(runScript(CONTACT, ['--project', dir]).status, 0);
  assert.strictEqual(runScript(APPROVE, ['--project', dir, '--stage', 'contact']).status, 0);

  const cfgPath = path.join(dir, 'project.json');
  const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));

  // Cambiar approval_frames de auto a array => cambia el modo de selección.
  cfg.approval_frames = [{ name: 'manual', frame: 5 }];
  fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2) + '\n');
  let check = runScript(APPROVE, ['--project', dir, '--stage', 'contact', '--check']);
  assert.strictEqual(check.status, 1, check.output);
  assert.match(check.output, /planos|selección|cambi/i);

  // Restaurar: la aprobación vuelve a estar vigente.
  cfg.approval_frames = 'auto';
  fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2) + '\n');
  check = runScript(APPROVE, ['--project', dir, '--stage', 'contact', '--check']);
  assert.strictEqual(check.status, 0, check.output);

  // Versión de selector desconocida => stale_plans.
  const original = readManifest(dir);
  writeManifest(dir, { ...original, selector_version: 'auto-999' });
  check = runScript(APPROVE, ['--project', dir, '--stage', 'contact', '--check']);
  assert.strictEqual(check.status, 1, check.output);
  assert.match(check.output, /selector|versión/i);
  writeManifest(dir, original);

  // Cambiar la selección registrada en el manifiesto => stale_plans.
  const tampered = JSON.parse(JSON.stringify(original));
  tampered.plans[0].frame = 8;
  writeManifest(dir, tampered);
  check = runScript(APPROVE, ['--project', dir, '--stage', 'contact', '--check']);
  assert.strictEqual(check.status, 1, check.output);
  assert.match(check.output, /planos|selección/i);
  writeManifest(dir, original);

  // Cambio de estructura visual del timeline => stale_visual.
  const timelinePath = path.join(dir, 'timeline.json');
  const timeline = JSON.parse(fs.readFileSync(timelinePath, 'utf8'));
  timeline.shots[0].end = 10;
  timeline.shots[1].start = 10;
  fs.writeFileSync(timelinePath, JSON.stringify(timeline, null, 2) + '\n');
  check = runScript(APPROVE, ['--project', dir, '--stage', 'contact', '--check']);
  assert.strictEqual(check.status, 1, check.output);
  assert.match(check.output, /contenido visual|caducó|stale/i);
});

test('--frames manual sigue teniendo precedencia absoluta sobre auto', () => {
  const dir = createFixture('manual-frames');
  const result = runScript(CONTACT, ['--project', dir, '--frames', '3,20']);
  assert.strictEqual(result.status, 0, result.output);
  const manifest = readManifest(dir);
  assert.strictEqual(manifest.selection_source, 'cli');
  assert.deepStrictEqual(manifest.plans.map(plan => [plan.name, plan.frame]), [['01', 3], ['02', 20]]);
  assert.strictEqual(manifest.selector_version, undefined);
  const approve = runScript(APPROVE, ['--project', dir, '--stage', 'contact']);
  assert.strictEqual(approve.status, 0, approve.output);
});

test('--max-plans inválido falla explícitamente sin tocar artefactos', () => {
  const dir = createFixture('invalid-max');
  const result = runScript(CONTACT, ['--project', dir]);
  assert.strictEqual(result.status, 0, result.output);
  const before = snapshotArtifacts(dir);
  for (const bad of ['0', '25', 'abc']) {
    const failed = runScript(CONTACT, ['--project', dir, '--max-plans', bad]);
    assert.strictEqual(failed.status, 1, failed.output);
    assert.match(failed.output, /entero entre 1 y 24/);
    assert.deepStrictEqual(snapshotArtifacts(dir), before);
  }
});

test('staging seguro: si falla la captura se conservan artefactos anteriores y se limpian temporales', () => {
  const dir = createFixture('staging-failure');
  const first = runScript(CONTACT, ['--project', dir]);
  assert.strictEqual(first.status, 0, first.output);
  const before = snapshotArtifacts(dir);
  const manifestBefore = readManifest(dir);

  // El frame 7 (primer plano auto) lanza un error en renderFrame.
  fs.writeFileSync(path.join(dir, 'scene', 'index.html'), makeSceneHtml({ throwAtFrame: 7 }));
  const failed = runScript(CONTACT, ['--project', dir]);
  assert.strictEqual(failed.status, 1, failed.output);
  assert.match(failed.output, /fallo simulado/);

  const afterSnap = snapshotArtifacts(dir);
  assert.deepStrictEqual(afterSnap, before, 'los artefactos anteriores deben permanecer intactos');
  assert.deepStrictEqual(readManifest(dir), manifestBefore, 'el manifiesto anterior debe permanecer intacto');
  assert.ok(!fs.readdirSync(plansDir(dir)).some(name => name.startsWith('.staging-')));
});
