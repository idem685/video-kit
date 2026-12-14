/**
 * status.js — estado consolidado de solo lectura.
 * Fixtures sintéticos en os.tmpdir(); no toca projects/ ni escribe archivos.
 */
const { test, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const KIT = name => path.join(ROOT, 'kit', name);
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'videokit-status-'));

function runScript(name, args) {
  const result = spawnSync(process.execPath, [KIT(name), ...args], { encoding: 'utf8', cwd: ROOT });
  return {
    status: result.status,
    stdout: result.stdout || '',
    stderr: result.stderr || '',
    output: `${result.stdout || ''}${result.stderr || ''}`
  };
}

function runStatus(projectDir, extra = []) {
  const result = runScript('status.js', ['--project', projectDir, '--json', ...extra]);
  let json = null;
  try { json = JSON.parse(result.stdout); } catch {}
  return { ...result, json };
}

function sha1File(file) {
  return crypto.createHash('sha1').update(fs.readFileSync(file)).digest('hex');
}

function snapshotTree(root) {
  const result = {};
  const walk = dir => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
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
          sha1: sha1File(full)
        };
      }
    }
  };
  walk(root);
  return result;
}

function createProject(name) {
  const dir = path.join(TMP, name);
  for (const sub of [
    'scene', 'assets', 'candidates',
    'renders/frames', 'renders/previews', 'renders/entrega', 'renders/qc'
  ]) fs.mkdirSync(path.join(dir, sub), { recursive: true });
  fs.writeFileSync(path.join(dir, 'project.json'), JSON.stringify({
    name,
    title: 'Status Fixture',
    width: 160,
    height: 96,
    fps: 10,
    duration_sec: 1,
    total_frames: 10,
    accent: '#E11D2E',
    scene: 'scene/index.html',
    timeline: 'timeline.json',
    elements: {},
    content: { lines: ['a', 'b', 'c'] },
    approval_frames: 'auto',
    paths: {
      frames: 'renders/frames',
      previews: 'renders/previews',
      delivery: 'renders/entrega',
      qc: 'renders/qc'
    },
    outputs: { video: `renders/entrega/${name}.mp4` },
    audio: { mix: '' },
    tools: {}
  }, null, 2) + '\n');
  fs.writeFileSync(path.join(dir, 'timeline.json'), JSON.stringify({
    version: 'v1',
    fps: 10,
    duration_sec: 1,
    total_frames: 10,
    acts: [{ id: 'a1', start: 0, end: 10 }],
    shots: [
      { id: 's1', act: 'a1', label: 'Uno', start: 0, end: 5 },
      { id: 's2', act: 'a1', label: 'Dos', start: 5, end: 10 }
    ],
    subtitles: [],
    cues: []
  }, null, 2) + '\n');
  fs.writeFileSync(path.join(dir, 'scene', 'index.html'), `<!DOCTYPE html>
<html lang="es"><head><meta charset="utf-8"><style>
html,body{margin:0;width:100vw;height:100vh;overflow:hidden;background:#111;color:#fff;font:12vmin/1 Arial,sans-serif}
#stage{display:flex;align-items:center;justify-content:center;width:100vw;height:100vh}
</style></head><body><div id="stage"></div><script>
(function(){
  var total=(window.__PROJECT__ && window.__PROJECT__.total_frames) || 10;
  var stage=document.getElementById('stage');
  window.renderFrame=function(n){var f=Math.max(0,Math.min(total-1,Number(n)||0));stage.textContent='F'+f;stage.style.background=(f%2===0)?'#123':'#321';};
  window.renderFrame(0);
  window.__ready=true;
})();
</script></body></html>`);
  return dir;
}

after(() => fs.rmSync(TMP, { recursive: true, force: true }));

test('ciclo completo de estados: new → contact → draft → master → delivery → master alterado', () => {
  const dir = createProject('lifecycle');

  // 1) Proyecto nuevo sin artefactos.
  let res = runStatus(dir);
  assert.strictEqual(res.status, 0, res.output);
  let st = res.json;
  assert.strictEqual(st.project.type, 'new');
  assert.strictEqual(st.project.stage, 'contact');
  assert.strictEqual(st.contact.status, 'missing');
  assert.strictEqual(st.draft.status, 'missing');
  assert.strictEqual(st.master.status, 'missing');
  assert.strictEqual(st.qc.status, 'missing');
  assert.strictEqual(st.delivery.verified, false);
  assert.strictEqual(st.next_allowed.operation, 'contact');
  assert.match(st.next_allowed.command, /contact\.js/);

  // 2) Contact generado (auto) pero sin aprobar.
  assert.strictEqual(runScript('contact.js', ['--project', dir]).status, 0);
  res = runStatus(dir);
  assert.strictEqual(res.status, 0, res.output);
  st = res.json;
  assert.strictEqual(st.project.type, 'A');
  assert.strictEqual(st.contact.status, 'not_approved');
  assert.strictEqual(st.contact.selection_source, 'auto');
  assert.strictEqual(st.contact.approved, false);
  assert.strictEqual(st.next_allowed.operation, 'approve');
  assert.strictEqual(st.next_allowed.requires_human, true);
  assert.match(st.next_allowed.command, /approve\.js.*--stage contact/);

  // 3) Contact aprobado.
  assert.strictEqual(runScript('approve.js', ['--project', dir, '--stage', 'contact']).status, 0);
  res = runStatus(dir);
  st = res.json;
  assert.strictEqual(st.contact.status, 'approved');
  assert.strictEqual(st.contact.approved, true);
  assert.strictEqual(st.next_allowed.operation, 'render');
  assert.match(st.next_allowed.command, /render\.js.*--profile draft/);

  // 4) Draft incompleto.
  assert.strictEqual(runScript('render.js', [
    '--project', dir, '--profile', 'draft', '--format', 'jpeg', '--from', '0', '--to', '5'
  ]).status, 0);
  res = runStatus(dir);
  st = res.json;
  assert.strictEqual(st.draft.status, 'incomplete');
  assert.strictEqual(st.draft.frames.complete, false);
  assert.strictEqual(st.next_allowed.operation, 'render');

  // 5) Draft con frames completos pero sin MP4 => pending.
  assert.strictEqual(runScript('render.js', ['--project', dir, '--profile', 'draft', '--format', 'jpeg']).status, 0);
  res = runStatus(dir);
  st = res.json;
  assert.strictEqual(st.draft.status, 'pending');
  assert.strictEqual(st.draft.frames.complete, true);
  assert.strictEqual(st.next_allowed.operation, 'encode');
  assert.match(st.next_allowed.command, /encode\.js.*--profile draft/);

  // 6) Draft encodado sin aprobación => not_approved.
  assert.strictEqual(runScript('encode.js', ['--project', dir, '--profile', 'draft', '--ext', 'jpg']).status, 0);
  res = runStatus(dir);
  st = res.json;
  assert.strictEqual(st.draft.status, 'not_approved');
  assert.strictEqual(st.next_allowed.operation, 'approve');
  assert.strictEqual(st.next_allowed.requires_human, true);
  assert.match(st.next_allowed.command, /approve\.js.*--stage draft/);

  // 7) Draft aprobado => master pendiente.
  assert.strictEqual(runScript('approve.js', ['--project', dir, '--stage', 'draft']).status, 0);
  res = runStatus(dir);
  st = res.json;
  assert.strictEqual(st.draft.status, 'approved');
  assert.strictEqual(st.project.stage, 'master');
  assert.strictEqual(st.next_allowed.operation, 'render');
  assert.match(st.next_allowed.command, /render\.js.*--profile master/);

  // 8) Master renderizado sin encode => encode.
  assert.strictEqual(runScript('render.js', ['--project', dir, '--profile', 'master']).status, 0);
  res = runStatus(dir);
  st = res.json;
  assert.strictEqual(st.master.frames.complete, true);
  assert.strictEqual(st.next_allowed.operation, 'encode');
  assert.match(st.next_allowed.command, /encode\.js.*--profile master/);

  // 9) Master encodado sin QC => QC y entrega no verificada.
  assert.strictEqual(runScript('encode.js', ['--project', dir, '--profile', 'master', '--ext', 'png']).status, 0);
  res = runStatus(dir);
  st = res.json;
  assert.strictEqual(st.master.encode.verified, true);
  assert.strictEqual(st.qc.status, 'missing');
  assert.strictEqual(st.delivery.verified, false);
  assert.strictEqual(st.next_allowed.operation, 'qc');
  assert.match(st.next_allowed.command, /qc\.js.*--loudness/);

  // 10) QC validado (sin audio) => delivery.verified true y próximo deliver.
  assert.strictEqual(runScript('qc.js', ['--project', dir, '--loudness']).status, 0);
  res = runStatus(dir);
  st = res.json;
  assert.strictEqual(st.qc.status, 'approved');
  assert.strictEqual(st.qc.validation_status, 'validated');
  assert.strictEqual(st.qc.current, true);
  assert.strictEqual(st.delivery.verified, true);
  assert.strictEqual(st.master.status, 'approved');
  assert.strictEqual(st.project.stage, 'delivery');
  assert.strictEqual(st.blockers.length, 0);
  assert.strictEqual(st.next_allowed.operation, 'deliver');
  assert.strictEqual(st.next_allowed.requires_human, true);
  assert.strictEqual(st.delivery.alternates.length, 1);
  assert.strictEqual(st.delivery.alternates[0].classification, 'draft');

  // 11) --no-hash: no verifica SHA1, no confirma entrega.
  const noHash = runStatus(dir, ['--no-hash']);
  assert.strictEqual(noHash.status, 0, noHash.output);
  assert.strictEqual(noHash.json.delivery.verified, false);
  assert.strictEqual(noHash.json.master.encode.status, 'not_verifiable');
  assert.strictEqual(noHash.json.qc.status, 'not_verifiable');
  assert.ok(noHash.json.encodes.entries.every(entry => entry.verified === null || entry.verified === false));
  assert.strictEqual(noHash.json.master.encode.sha1_match, null);

  // 12) Master alterado después del QC => QC stale, encode invalid, delivery false.
  const master = path.join(dir, 'renders', 'entrega', 'lifecycle.mp4');
  fs.appendFileSync(master, Buffer.from('alterado'));
  res = runStatus(dir);
  assert.strictEqual(res.status, 0, res.output);
  st = res.json;
  assert.strictEqual(st.delivery.verified, false);
  assert.strictEqual(st.qc.status, 'stale');
  assert.ok(st.master.encode.status === 'invalid' || st.master.encode.status === 'stale');
  assert.ok(st.master.status === 'invalid' || st.master.status === 'stale');
  assert.strictEqual(st.next_allowed.operation, 'encode');
});

test('legacy v1 y PROJECT.md nunca infieren aprobación', () => {
  const dir = createProject('legacy');
  fs.mkdirSync(path.join(dir, 'renders', 'previews', 'plans'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'renders', '.approval.json'), JSON.stringify({
    version: 1,
    approvals: {
      contact: { stage: 'contact', approved_at: '2020-01-01T00:00:00.000Z' },
      draft: { stage: 'draft', approved_at: '2020-01-01T00:00:00.000Z' }
    }
  }, null, 2));
  fs.writeFileSync(path.join(dir, 'PROJECT.md'), '# PROJECT\n\nContact aprobado. Draft aprobado.\n');
  const res = runStatus(dir);
  assert.strictEqual(res.status, 0, res.output);
  const st = res.json;
  assert.strictEqual(st.project.type, 'B');
  assert.strictEqual(st.contact.status, 'missing');
  assert.strictEqual(st.contact.approved, false);
  assert.strictEqual(st.draft.approved, false);
  assert.strictEqual(st.delivery.verified, false);
  assert.notStrictEqual(st.next_allowed.operation, 'deliver');
});

test('JSON corrupto en artefactos y runs.jsonl es tolerado sin crash', () => {
  const dir = createProject('corrupt');
  fs.mkdirSync(path.join(dir, 'renders', 'previews', 'plans'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'renders', 'previews', 'plans', '.contact_manifest.json'), '{ roto');
  fs.writeFileSync(path.join(dir, 'renders', 'entrega', '.encodes.json'), '{ roto');
  fs.writeFileSync(path.join(dir, 'renders', 'qc', 'qc_corrupt.json'), '{ roto');
  fs.writeFileSync(path.join(dir, 'renders', 'runs.jsonl'), [
    JSON.stringify({ ts: 't1', script: 'render', status: 'ok', wall_ms: 10, frames_total: 10, frames_rendered: 10 }),
    'linea corrupta {{{',
    JSON.stringify({ ts: 't2', script: 'qc', status: 'ok', qc_passes: 1, wall_ms: 5 })
  ].join('\n') + '\n');
  const res = runStatus(dir);
  assert.strictEqual(res.status, 0, res.output);
  const st = res.json;
  assert.ok(['A', 'B', 'C'].includes(st.project.type));
  assert.strictEqual(st.contact.status, 'invalid');
  assert.strictEqual(st.encodes.valid_structure, false);
  assert.strictEqual(st.qc.status, 'invalid');
  assert.strictEqual(st.runs.corrupted_lines, 1);
  assert.strictEqual(st.runs.valid_lines, 2);
  assert.strictEqual(st.runs.last_render.status, 'ok');
  assert.strictEqual(st.runs.last_qc.qc_passes, 1);
  assert.strictEqual(st.next_allowed.operation, 'contact');
});

test('errores de argumentos y proyecto inválido: exit 1 por stderr, sin JSON en stdout', () => {
  const noProject = spawnSync(process.execPath, [KIT('status.js'), '--json'], { encoding: 'utf8', cwd: ROOT });
  assert.strictEqual(noProject.status, 1);
  assert.strictEqual(noProject.stdout, '');
  assert.match(noProject.stderr, /Uso: node kit\/status\.js --project/);

  const missingDir = path.join(TMP, 'no-existe');
  const missing = spawnSync(process.execPath, [KIT('status.js'), '--project', missingDir, '--json'], { encoding: 'utf8', cwd: ROOT });
  assert.strictEqual(missing.status, 1);
  assert.strictEqual(missing.stdout, '');
  assert.match(missing.stderr, /No encuentro project\.json/);

  const corruptDir = path.join(TMP, 'project-json-roto');
  fs.mkdirSync(corruptDir, { recursive: true });
  fs.writeFileSync(path.join(corruptDir, 'project.json'), '{ roto');
  const corrupt = spawnSync(process.execPath, [KIT('status.js'), '--project', corruptDir, '--json'], { encoding: 'utf8', cwd: ROOT });
  assert.strictEqual(corrupt.status, 1);
  assert.strictEqual(corrupt.stdout, '');
  assert.ok(corrupt.stderr.trim().length > 0);
});

test('status es estrictamente de solo lectura (incluido estado bloqueado)', () => {
  const dir = createProject('readonly');
  const before = snapshotTree(dir);
  const jsonRun = runStatus(dir);
  assert.strictEqual(jsonRun.status, 0, jsonRun.output);
  const humanRun = runScript('status.js', ['--project', dir]);
  assert.strictEqual(humanRun.status, 0, humanRun.output);
  assert.match(humanRun.stdout, /Estado — readonly/);
  const after = snapshotTree(dir);
  assert.deepStrictEqual(after, before, 'status no debe escribir ni modificar archivos');
  assert.strictEqual(fs.existsSync(path.join(dir, 'renders', 'runs.jsonl')), false);
});
