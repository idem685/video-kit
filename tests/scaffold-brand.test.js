/**
 * Regresiones de scaffold: biblioteca de marca y compatibilidad.
 *
 * - `--brand lo-que-dicen` copia archivos reales (sin symlinks) de
 *   assets/brands/lo-que-dicen/ preservando la estructura esperada.
 * - Marca inexistente: error claro, sin proyecto a medio crear.
 * - Sin `--brand`: comportamiento histórico intacto.
 *
 * Todo trabaja en un directorio temporal; no toca projects/.
 */
const { test, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'videokit-scaffold-brand-'));
const KIT = name => path.join(ROOT, 'kit', name);
const BRAND_ROOT = path.join(ROOT, 'assets', 'brands', 'lo-que-dicen');

function runScaffold(args) {
  const result = spawnSync(process.execPath, [KIT('scaffold.js'), ...args], {
    encoding: 'utf8',
    cwd: ROOT
  });
  return { status: result.status, output: `${result.stdout || ''}${result.stderr || ''}` };
}

function sha1File(file) {
  return crypto.createHash('sha1').update(fs.readFileSync(file)).digest('hex');
}

function assertRealFile(projectDir, relative) {
  const full = path.join(projectDir, relative);
  assert.ok(fs.existsSync(full), `debe existir ${relative}`);
  const stat = fs.lstatSync(full);
  assert.ok(stat.isFile(), `${relative} debe ser un archivo regular`);
  assert.ok(!stat.isSymbolicLink(), `${relative} no debe ser un symlink`);
}

after(() => fs.rmSync(TMP, { recursive: true, force: true }));

test('scaffold --brand copia archivos reales de la biblioteca y preserva la estructura', () => {
  const slug = 'brand-demo';
  const outDir = path.join(TMP, 'brand');
  fs.mkdirSync(outDir, { recursive: true });
  const result = runScaffold(['--project', slug, '--brand', 'lo-que-dicen', '--out', outDir]);
  assert.strictEqual(result.status, 0, result.output);
  assert.match(result.output, /Marca: lo-que-dicen/);

  const projectDir = path.join(outDir, slug);
  const manifest = JSON.parse(fs.readFileSync(path.join(BRAND_ROOT, 'brand_manifest.json'), 'utf8'));
  assert.ok(Array.isArray(manifest.files) && manifest.files.length > 0, 'el manifiesto de marca debe listar archivos');

  for (const entry of manifest.files) {
    assertRealFile(projectDir, entry.project_destination);
    const copied = path.join(projectDir, entry.project_destination);
    const source = path.join(BRAND_ROOT, entry.path);
    assert.strictEqual(sha1File(copied), sha1File(source), `${entry.project_destination} debe ser copia exacta`);
  }

  // Estructura mínima exigida explícitamente por el flujo.
  assertRealFile(projectDir, 'assets/brand/logo_loquedicen.png');
  assertRealFile(projectDir, 'assets/fonts/Anton-Regular.ttf');
  assertRealFile(projectDir, 'assets/fonts/OFL_Anton.txt');
  assertRealFile(projectDir, 'assets/textures/grain.png');
  assertRealFile(projectDir, 'audio/base/music/music_tapis_eugenio_mininni.mp3');
  assertRealFile(projectDir, 'audio/base/sfx/sfx_typewriter_soft_click_1125.wav');
  assertRealFile(projectDir, 'audio/base/licenses/mixkit_licenses.txt');
});

test('scaffold --brand falla con un nombre de marca inexistente y no crea el proyecto', () => {
  const slug = 'marca-inexistente-demo';
  const outDir = path.join(TMP, 'missing');
  fs.mkdirSync(outDir, { recursive: true });
  const result = runScaffold(['--project', slug, '--brand', 'marca-que-no-existe', '--out', outDir]);
  assert.strictEqual(result.status, 1, result.output);
  assert.match(result.output, /No existe la marca "marca-que-no-existe"/);
  assert.ok(!fs.existsSync(path.join(outDir, slug)), 'no debe quedar un proyecto a medio crear');
});

test('scaffold sin --brand conserva el comportamiento anterior', () => {
  const slug = 'sin-marca-demo';
  const outDir = path.join(TMP, 'no-brand');
  fs.mkdirSync(outDir, { recursive: true });
  const result = runScaffold([slug, '--duration', '2', '--out', outDir]);
  assert.strictEqual(result.status, 0, result.output);

  const projectDir = path.join(outDir, slug);
  const config = JSON.parse(fs.readFileSync(path.join(projectDir, 'project.json'), 'utf8'));
  assert.strictEqual(config.name, slug);
  assert.strictEqual(config.approval_frames, 'auto');
  assert.ok(fs.existsSync(path.join(projectDir, 'scene', 'index.html')));
  assert.ok(fs.existsSync(path.join(projectDir, 'audio', 'audio-manifest.json')));
  assert.ok(!fs.existsSync(path.join(projectDir, 'assets', 'brand')), 'sin --brand no debe copiar marca');
  assert.ok(!fs.existsSync(path.join(projectDir, 'assets', 'fonts')), 'sin --brand no debe copiar tipografías');
  assert.ok(!fs.existsSync(path.join(projectDir, 'audio', 'base')), 'sin --brand no debe copiar audio base');
});
