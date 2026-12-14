#!/usr/bin/env node
/**
 * approval.js — gates de aprobación humana del kit (contact → draft → master).
 *
 * Este módulo es la única fuente de verdad sobre qué etapa está aprobada y si
 * la aprobación sigue vigente. Lo consumen approve.js (registra), render.js y
 * encode.js (bloquean) y mux-audio.js (no permite cambiar el audio aprobado).
 *
 * Etapas y perfiles:
 *   contact  — hoja de contactos / styleframes (contact.js, scale <= 0.5).
 *   draft    — video completo en resolución de revisión (render.js/encode.js).
 *   master   — resolución nativa (render.js/encode.js).
 *   explore  — exploración interna: frames sueltos a escala reducida, sin gate
 *              y nunca encodeable como draft/master.
 *
 * Registro: renders/.approval.json. Las aprobaciones son independientes por
 * etapa (aprobar draft no borra contact). No se borran solas cuando caducan:
 * se conservan como registro histórico y checkStage() las reporta caducadas
 * con el motivo concreto (qué cambió). --revoke las elimina a pedido.
 *
 * Identidades:
 *   - contact: visual_hash + render_key de captura + huella de planos
 *     (approval_frames) + sha1 de cada plano y de la hoja.
 *   - draft: content_hash = identidad del CONTENIDO audiovisual aprobado
 *     (visual_hash + identidad de frames + sha1 de la mezcla + fps/duración),
 *     más reviewed_artifact (sha1 del MP4 que el usuario revisó y los
 *     parámetros técnicos con los que se generó, informativos).
 *     Los parámetros de compresión del master NO forman parte de la
 *     aprobación: el master puede usar su propio perfil técnico.
 *
 * Ningún archivo de proyecto (brief, AGENTS.md del proyecto, prompts, docs de
 * arte) puede desactivar estos gates. approve.js valida que el registro exista
 * y siga vigente; que se haya esperado una confirmación humana explícita es una
 * responsabilidad operativa del agente, no algo que el código pueda autenticar.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { computeHashes } = require('./project');
const { resolveContactSelection, SELECTOR_VERSION, DEFAULT_SELECTOR_VERSION } = require('./contact-plans');

const APPROVAL_VERSION = 2;
const CONTACT = 'contact';
const DRAFT = 'draft';
const MASTER = 'master';
const EXPLORE = 'explore';
const CONTACT_SELECTION_CLI = 'cli';
const CONTACT_SELECTION_CONFIG = 'config';
const CONTACT_SELECTION_AUTO = 'auto';
const CONTACT_SELECTION_DEFAULT = 'default';

// ---------------------------------------------------------------------------
// Utilidades
// ---------------------------------------------------------------------------

function sha1Text(value) {
  return crypto.createHash('sha1').update(String(value)).digest('hex');
}

function sha1File(file) {
  const hash = crypto.createHash('sha1');
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.alloc(1024 * 1024);
    let read;
    while ((read = fs.readSync(fd, buf, 0, buf.length, null)) > 0) {
      hash.update(buf.subarray(0, read));
    }
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest('hex');
}

function readJson(file, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    return fallback;
  }
}

function writeJsonAtomic(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp.${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + '\n', 'utf8');
  let lastErr = null;
  for (let attempt = 0; attempt < 12; attempt++) {
    try {
      fs.renameSync(tmp, file);
      return;
    } catch (err) {
      lastErr = err;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
    }
  }
  try { fs.unlinkSync(tmp); } catch {}
  throw lastErr;
}

function projectRel(project, abs) {
  return path.relative(project.dir, abs).split(path.sep).join('/');
}

function cliProjectPath(project) {
  const rel = path.relative(process.cwd(), project.dir);
  return rel && !rel.startsWith('..') ? rel.split(path.sep).join('/') : project.dir;
}

function fileInfo(file) {
  try {
    const stat = fs.statSync(file);
    if (!stat.isFile() || !stat.size) return null;
    return { sha1: sha1File(file), bytes: stat.size };
  } catch {
    return null;
  }
}

function currentVisualHash(project) {
  return computeHashes(project, {}).visual_hash;
}

// ---------------------------------------------------------------------------
// Registro de aprobaciones
// ---------------------------------------------------------------------------

function approvalPath(project) {
  return path.join(project.dir, 'renders', '.approval.json');
}

function readApprovals(project) {
  const data = readJson(approvalPath(project), null);
  if (!data || data.version !== APPROVAL_VERSION || !data.approvals || typeof data.approvals !== 'object') {
    return { version: APPROVAL_VERSION, project: project.config.name || null, approvals: {} };
  }
  return data;
}

function writeApprovals(project, data) {
  writeJsonAtomic(approvalPath(project), data);
}

function revokeApproval(project, stage) {
  const data = readApprovals(project);
  if (!data.approvals[stage]) return false;
  delete data.approvals[stage];
  writeApprovals(project, data);
  return true;
}

// ---------------------------------------------------------------------------
// Etapa contact (contact sheet / styleframes)
// ---------------------------------------------------------------------------

function contactPaths(project) {
  const root = path.join(project.previewDir, 'plans');
  return {
    root,
    manifest: path.join(root, '.contact_manifest.json'),
    sheet: path.join(root, 'plan_contact_sheet.png')
  };
}

// Planos efectivos: --frames manda; si no, project.json → approval_frames;
// si no hay, inicio/medio/cierre. Siempre acotados a la timeline.
function approvalFrames(project, raw) {
  let list;
  if (raw) {
    list = String(raw).split(',').map((n, i) => ({ name: String(i + 1).padStart(2, '0'), frame: parseInt(n, 10) }));
  } else {
    const configured = project.config.approval_frames;
    if (Array.isArray(configured) && configured.length) {
      list = configured.map((item, i) => ({
        name: typeof item === 'number' ? String(i + 1).padStart(2, '0') : (item.name || String(i + 1).padStart(2, '0')),
        frame: typeof item === 'number' ? item : Number(item.frame)
      }));
    } else {
      list = [
        { name: 'inicio', frame: 0 },
        { name: 'medio', frame: Math.floor(project.frames / 2) },
        { name: 'cierre', frame: project.frames - 1 }
      ];
    }
  }
  return list.filter(item => Number.isFinite(item.frame) && item.frame >= 0 && item.frame < project.frames);
}

function framesIdentityHash(frames) {
  return sha1Text(JSON.stringify(frames.map(item => ({ name: String(item.name), frame: Number(item.frame) }))));
}

function contactFingerprint(manifest, framesIdentity) {
  const plans = (Array.isArray(manifest.plans) ? manifest.plans : [])
    .map(plan => `${plan.file}:${plan.sha1}`)
    .sort();
  const sheet = manifest.sheet ? `${manifest.sheet.file}:${manifest.sheet.sha1}` : 'sin-hoja';
  return sha1Text([
    manifest.visual_hash,
    manifest.render_key,
    framesIdentity,
    plans.join('|'),
    sheet
  ].join('||'));
}

function inspectContact(project) {
  const paths = contactPaths(project);
  const fail = (reason, message) => ({ ok: false, stage: CONTACT, reason, message });

  if (!fs.existsSync(paths.manifest)) {
    return fail('missing', `No hay contact sheet registrado (falta ${projectRel(project, paths.manifest)}). Generá la hoja con: node kit/contact.js --project ${cliProjectPath(project)}`);
  }
  const manifest = readJson(paths.manifest, null);
  if (!manifest || manifest.profile !== CONTACT || !manifest.visual_hash || !manifest.render_key) {
    return fail('invalid', 'El registro del contact sheet es inválido o de una versión anterior del kit. Regeneralo con kit/contact.js.');
  }
  const scale = Number(manifest.scale !== undefined ? manifest.scale : 0.5);
  const hashes = computeHashes(project, { scale, format: 'png' });
  if (manifest.visual_hash !== hashes.visual_hash) {
    return fail('stale_visual', 'El contenido visual cambió desde que se generó el contact sheet (scene/, assets/, config visual o timeline). Regeneralo y volvé a mostrarlo.');
  }
  if (manifest.render_key !== hashes.render_key) {
    return fail('stale_capture', 'El contact sheet se capturó con otros parámetros de captura (escala o navegador). Regeneralo con kit/contact.js.');
  }
  const plans = Array.isArray(manifest.plans) ? manifest.plans : [];
  if (!plans.length) return fail('invalid', 'El contact sheet no registró planos. Regeneralo.');
  if (!manifest.frames_identity) {
    return fail('invalid', 'El registro del contact sheet no identifica la selección de planos. Regeneralo con kit/contact.js.');
  }
  const effectiveFrames = plans.map(plan => ({ name: String(plan.name), frame: Number(plan.frame) }));
  const effectiveIdentity = framesIdentityHash(effectiveFrames);
  if (manifest.frames_identity !== effectiveIdentity) {
    return fail('stale_plans', 'La selección de planos del contact sheet cambió después de generarse. Regenerá el contact sheet y mostralo de nuevo.');
  }
  const configIdentity = framesIdentityHash(approvalFrames(project, null));
  const selectionSource = manifest.selection_source || 'config';
  if (selectionSource === CONTACT_SELECTION_CLI) {
    if (!manifest.config_frames_identity || manifest.config_frames_identity !== configIdentity) {
      return fail('stale_plans', 'Cambiaron los planos declarados en approval_frames. Regenerá el contact sheet para revisar los planos actuales.');
    }
  } else if (selectionSource === CONTACT_SELECTION_CONFIG) {
    if (manifest.frames_identity !== configIdentity) {
      return fail('stale_plans', 'Cambiaron los planos declarados en approval_frames. Regenerá el contact sheet para revisar los planos actuales.');
    }
    if (manifest.config_frames_identity && manifest.config_frames_identity !== configIdentity) {
      return fail('stale_plans', 'Cambiaron los planos declarados en approval_frames. Regenerá el contact sheet para revisar los planos actuales.');
    }
  } else if (selectionSource === CONTACT_SELECTION_AUTO || selectionSource === CONTACT_SELECTION_DEFAULT) {
    const expectedSelector = selectionSource === CONTACT_SELECTION_AUTO ? SELECTOR_VERSION : DEFAULT_SELECTOR_VERSION;
    if (manifest.selector_version !== expectedSelector) {
      return fail(
        'stale_plans',
        `La versión del selector de planos (${manifest.selector_version === undefined ? 'ausente' : manifest.selector_version}) no es reproducible por el kit actual (${expectedSelector}). Regenerá el contact sheet y mostralo de nuevo.`
      );
    }
    if (selectionSource === CONTACT_SELECTION_AUTO
      && (!Number.isInteger(manifest.max_auto_plans) || manifest.max_auto_plans < 1 || manifest.max_auto_plans > 24)) {
      return fail('stale_plans', 'El contact automático no registra un max_auto_plans válido (entero 1..24). Regenerá el contact sheet.');
    }
    let expected;
    try {
      expected = resolveContactSelection(project, {
        framesArg: null,
        maxAutoPlans: manifest.max_auto_plans
      });
    } catch (error) {
      return fail('stale_plans', `No se pudo reproducir la selección de planos: ${error.message} Regenerá el contact sheet.`);
    }
    if (expected.source !== selectionSource || expected.selector_version !== manifest.selector_version) {
      return fail('stale_plans', 'Cambió el modo de selección de planos (approval_frames o estructura del timeline). Regenerá el contact sheet.');
    }
    if (selectionSource === CONTACT_SELECTION_AUTO && expected.max_auto_plans !== manifest.max_auto_plans) {
      return fail('stale_plans', 'Cambió el tope de planos automáticos respecto del manifiesto. Regenerá el contact sheet.');
    }
    if (framesIdentityHash(expected.frames) !== manifest.frames_identity) {
      return fail('stale_plans', 'La selección automática de planos cambió respecto de la hoja generada. Regenerá el contact sheet.');
    }
  } else {
    return fail('invalid', `Origen de selección de planos desconocido (${selectionSource}). Regenerá el contact sheet con kit/contact.js.`);
  }
  for (const plan of plans) {
    const full = path.join(paths.root, plan.file);
    if (!fs.existsSync(full) || !fs.statSync(full).size) {
      return fail('artifact_changed', `Falta el plano ${plan.file} del contact sheet. Regeneralo.`);
    }
    if (plan.sha1 && sha1File(full) !== plan.sha1) {
      return fail('artifact_changed', `El plano ${plan.file} cambió después de armarse la hoja. Regenerá el contact sheet y mostralo de nuevo.`);
    }
  }
  if (!manifest.sheet || !manifest.sheet.file) {
    return fail('invalid', 'La hoja de contactos no se generó. Regenerala con kit/contact.js.');
  }
  const sheet = path.join(paths.root, manifest.sheet.file);
  if (!fs.existsSync(sheet) || !fs.statSync(sheet).size) {
    return fail('artifact_changed', 'No encuentro la hoja de contactos. Regenerala con kit/contact.js.');
  }
  if (manifest.sheet.sha1 && sha1File(sheet) !== manifest.sheet.sha1) {
    return fail('artifact_changed', 'La hoja de contactos cambió después de generarse. Regenerala y mostrala de nuevo.');
  }
  return {
    ok: true,
    stage: CONTACT,
    manifest,
    paths,
    frames: effectiveFrames,
    frames_identity: manifest.frames_identity,
    fingerprint: contactFingerprint(manifest, manifest.frames_identity)
  };
}

// ---------------------------------------------------------------------------
// Etapa draft (frames + mezcla + MP4 revisado)
// ---------------------------------------------------------------------------

function frameExt(format) {
  return format === 'jpeg' ? 'jpg' : 'png';
}

function frameName(n, format) {
  return `f_${String(n).padStart(5, '0')}.${frameExt(format)}`;
}

function inferManifestProfile(project, dir, manifest) {
  const declared = manifest && manifest.profile;
  if (declared === DRAFT || declared === MASTER || declared === EXPLORE) return declared;
  const scale = Number(manifest && manifest.scale !== undefined ? manifest.scale : 1);
  const native = path.resolve(dir) === path.resolve(project.outDir);
  if (scale < 1 && !native) return DRAFT;
  if (scale === 1 && native) return MASTER;
  return null;
}

function framesIdentity(project, manifest, dir) {
  const format = manifest.format || 'png';
  const scale = Number(manifest.scale !== undefined ? manifest.scale : 1);
  const frames = Array.isArray(manifest.frames) ? [...manifest.frames].sort() : [];
  return {
    profile: inferManifestProfile(project, dir, manifest),
    render_key: manifest.render_key,
    format,
    quality: manifest.quality === null || manifest.quality === undefined ? null : manifest.quality,
    scale,
    width: Number(manifest.output_width || Math.round(project.width * scale)),
    height: Number(manifest.output_height || Math.round(project.height * scale)),
    fps: Number(manifest.fps || project.fps),
    count: frames.length,
    list_hash: sha1Text(frames.join('|'))
  };
}

function inspectFrames(project, dir, expected) {
  const rel = projectRel(project, dir);
  const fail = (reason, message) => ({ ok: false, stage: expected, reason, message });
  const manifestPath = path.join(dir, '.render_manifest.json');
  if (!fs.existsSync(manifestPath)) {
    return fail('missing_frames', `No hay frames renderizados en ${rel}.`);
  }
  const manifest = readJson(manifestPath, null);
  if (!manifest || !manifest.render_key || !manifest.visual_hash) {
    return fail('invalid_manifest', `El manifiesto de ${rel} es de una versión anterior del kit. Re-renderizá ese perfil.`);
  }
  const profile = inferManifestProfile(project, dir, manifest);
  if (profile !== expected) {
    return fail('profile_mismatch', `Los frames de ${rel} son de perfil ${profile || 'desconocido'} y se esperaba ${expected}.`);
  }
  const format = manifest.format || 'png';
  const scale = Number(manifest.scale !== undefined ? manifest.scale : 1);
  const quality = manifest.quality === null || manifest.quality === undefined ? undefined : manifest.quality;
  const hashes = computeHashes(project, { scale, format, quality });
  if (manifest.visual_hash !== hashes.visual_hash) {
    return fail('stale_visual', `El contenido visual cambió desde que se renderizaron los frames de ${rel}.`);
  }
  if (manifest.render_key !== hashes.render_key) {
    return fail('stale_capture', `Los frames de ${rel} se generaron con otros parámetros de captura (o cambió el navegador). Re-renderizá.`);
  }
  const recorded = new Set(Array.isArray(manifest.frames) ? manifest.frames : []);
  const missing = [];
  for (let n = 0; n < project.frames; n++) {
    if (!recorded.has(frameName(n, format))) missing.push(n);
  }
  if (missing.length) {
    const head = missing.slice(0, 6).join(', ');
    return fail('incomplete_frames', `Faltan ${missing.length} frame(s) en ${rel} (${head}${missing.length > 6 ? '…' : ''}). Completá el render.`);
  }
  const absent = [];
  for (let n = 0; n < project.frames; n++) {
    let size = 0;
    try { size = fs.statSync(path.join(dir, frameName(n, format))).size; } catch {}
    if (!size) absent.push(n);
    if (absent.length >= 6) break;
  }
  if (absent.length) {
    return fail('incomplete_frames', `Faltan archivos de frame en ${rel} (${absent.join(', ')}${absent.length >= 6 ? '…' : ''}).`);
  }
  return { ok: true, stage: expected, dir, manifest, identity: framesIdentity(project, manifest, dir) };
}

function draftCandidates(project) {
  const base = project.outDir;
  if (!fs.existsSync(base)) return [];
  return fs.readdirSync(base, { withFileTypes: true })
    .filter(entry => entry.isDirectory() && /^draft_\d+x\d+$/.test(entry.name))
    .map(entry => path.join(base, entry.name))
    .sort();
}

function resolveAudio(project, override) {
  const configured = project.config.audio && project.config.audio.mix;
  const candidate = override || configured || null;
  if (!candidate) return null;
  const abs = path.resolve(project.dir, candidate);
  if (!fs.existsSync(abs) || !fs.statSync(abs).size) {
    return { missing: true, path: abs, rel: projectRel(project, abs) };
  }
  return {
    path: abs,
    rel: projectRel(project, abs),
    sha1: sha1File(abs),
    bytes: fs.statSync(abs).size
  };
}

function sameAudio(a, b) {
  if (!a && !b) return true;
  if (!a || !b) return false;
  return a.rel === b.rel && a.sha1 === b.sha1 && Number(a.bytes) === Number(b.bytes);
}

function encodeParams(project, opts = {}) {
  return {
    vcodec: 'libx264',
    crf: String(opts.crf !== undefined && opts.crf !== null && opts.crf !== '' ? opts.crf : '18'),
    preset: opts.preset || 'medium',
    pix_fmt: 'yuv420p',
    fps: Number(project.fps),
    audio_codec: 'aac',
    audio_bitrate: opts.bitrate || '192k',
    audio_rate: 48000,
    audio_channels: 2,
    shortest: true
  };
}

// Identidad del CONTENIDO audiovisual aprobado (visual + frames + mezcla).
// Los parámetros de compresión NO forman parte: el draft se aprueba por lo que
// se ve y se escucha, no por el crf/preset usados para revisarlo ni para el
// master. El archivo revisado se identifica aparte (reviewed_artifact.sha1).
function contentHash(content) {
  return sha1Text(JSON.stringify({
    visual_hash: content.visual_hash || null,
    fps: Number(content.fps),
    duration_sec: Number(content.duration_sec),
    frames: content.frames
      ? {
        render_key: content.frames.render_key,
        list_hash: content.frames.list_hash,
        width: Number(content.frames.width),
        height: Number(content.frames.height),
        format: content.frames.format || null,
        quality: content.frames.quality === undefined ? null : content.frames.quality,
        scale: Number(content.frames.scale),
        count: Number(content.frames.count)
      }
      : null,
    audio: content.audio ? { rel: content.audio.rel, sha1: content.audio.sha1, bytes: content.audio.bytes } : null
  }));
}

function encodeRegistryPath(project) {
  return path.join(project.deliveryDir, '.encodes.json');
}

function readEncodes(project) {
  const data = readJson(encodeRegistryPath(project), null);
  if (!data || !Array.isArray(data.entries)) return { version: 1, entries: [] };
  return data;
}

function recordEncode(project, entry) {
  const data = readEncodes(project);
  data.entries = data.entries.filter(item => item.out !== entry.out);
  data.entries.push(entry);
  writeJsonAtomic(encodeRegistryPath(project), data);
  writeJsonAtomic(path.join(project.dir, `${entry.out}.encode.json`), entry);
}

function draftContext(project, opts = {}) {
  const candidateDirs = opts.framesDir
    ? [path.resolve(project.dir, opts.framesDir)]
    : draftCandidates(project);
  if (!candidateDirs.length) {
    return {
      ok: false,
      kind: 'frames',
      message: `No hay frames de draft en ${projectRel(project, project.outDir)}. Renderizá el draft completo con: node kit/render.js --project ${cliProjectPath(project)} --profile draft`
    };
  }
  const inspected = [];
  const problems = [];
  for (const dir of candidateDirs) {
    const info = inspectFrames(project, dir, DRAFT);
    if (info.ok) inspected.push(info);
    else problems.push(`${projectRel(project, dir)}: ${info.message}`);
  }
  if (!inspected.length) {
    return { ok: false, kind: 'frames', message: `No hay un draft completo y vigente. ${problems.join(' ')}` };
  }
  // Si hay más de un draft válido, gana el manifiesto más reciente (o --frames).
  inspected.sort((a, b) => {
    const ma = fs.statSync(path.join(b.dir, '.render_manifest.json')).mtimeMs;
    const mb = fs.statSync(path.join(a.dir, '.render_manifest.json')).mtimeMs;
    return ma - mb;
  });
  const framesInfo = inspected[0];
  const audio = resolveAudio(project, opts.audio);
  if (audio && audio.missing) {
    return { ok: false, kind: 'audio', message: `No existe la mezcla de audio configurada: ${audio.rel}.` };
  }
  const frameEntries = readEncodes(project).entries.filter(entry => entry
    && entry.profile === DRAFT
    && entry.frames_render_key === framesInfo.identity.render_key
    && entry.frames_list_hash === framesInfo.identity.list_hash);
  const entries = frameEntries.filter(entry => sameAudio(entry.audio, audio));
  const usable = [];
  let changedArtifact = null;
  for (const entry of entries) {
    const info = fileInfo(path.resolve(project.dir, entry.out));
    if (!info) continue;
    if (!entry.artifact || entry.artifact.sha1 !== info.sha1) {
      if (!changedArtifact) changedArtifact = entry.out;
      continue;
    }
    usable.push({ entry, artifact: { rel: entry.out, sha1: info.sha1, bytes: info.bytes } });
  }
  if (!usable.length) {
    if (frameEntries.length && !entries.length) {
      return {
        ok: false,
        kind: 'audio',
        message: `La mezcla de audio cambió respecto del draft encodado (ahora: ${audio ? audio.rel : 'sin audio'}). Re-encodeá el draft con la mezcla vigente y pedí una nueva aprobación.`
      };
    }
    if (changedArtifact) {
      return {
        ok: false,
        kind: 'video',
        message: `El MP4 del draft cambió después de encodearse (${changedArtifact}). Re-encodeá el draft y pedí una nueva aprobación.`
      };
    }
    return {
      ok: false,
      kind: 'video',
      message: `No hay un MP4 de draft encodado para estos frames y esta mezcla. Encodeá el draft con: node kit/encode.js --project ${cliProjectPath(project)} --profile draft`
    };
  }
  usable.sort((a, b) => String(b.entry.created_at).localeCompare(String(a.entry.created_at)));
  const picked = usable[0];
  return {
    ok: true,
    frames: framesInfo.identity,
    frames_dir: framesInfo.dir,
    audio: audio ? { rel: audio.rel, sha1: audio.sha1, bytes: audio.bytes } : null,
    encode: picked.entry.encode,
    artifact: picked.artifact,
    evidence: picked.entry
  };
}

// ---------------------------------------------------------------------------
// Gates
// ---------------------------------------------------------------------------

function contactGateMessage(project) {
  return [
    'Falta la aprobación de la etapa contact (dirección visual).',
    `Generá la hoja con: node kit/contact.js --project ${cliProjectPath(project)}`,
    'Mostrala al usuario y pedile aprobación explícita. Recién después:',
    `  node kit/approve.js --project ${cliProjectPath(project)} --stage contact`
  ].join('\n');
}

function draftGateMessage(project) {
  return [
    'Falta la aprobación de la etapa draft (artefacto audiovisual en resolución de revisión).',
    'Mostrá el draft completo al usuario, con su QC, y pedile aprobación explícita. Recién después:',
    `  node kit/approve.js --project ${cliProjectPath(project)} --stage draft`
  ].join('\n');
}

function contextMessage(project, stage) {
  return stage === CONTACT ? contactGateMessage(project) : draftGateMessage(project);
}

function checkStage(project, stage, opts = {}) {
  if (stage === CONTACT) {
    const contact = inspectContact(project);
    if (!contact.ok) {
      return { ok: false, stage: CONTACT, status: contact.reason === 'missing' ? 'missing' : 'stale', reason: contact.reason, message: contact.message };
    }
    const data = readApprovals(project);
    const approval = data.approvals[CONTACT];
    if (!approval) {
      return { ok: false, stage: CONTACT, status: 'missing', reason: 'no_approval', message: contactGateMessage(project) };
    }
    const problems = [];
    if (approval.visual_hash !== contact.manifest.visual_hash) problems.push('contenido visual');
    if (approval.render_key !== contact.manifest.render_key) problems.push('parámetros de captura del contact');
    if (!approval.artifact || approval.artifact.fingerprint !== contact.fingerprint) problems.push('hoja de contactos o planos');
    if (!approval.artifact || approval.artifact.frames_identity !== contact.frames_identity) problems.push('planos declarados');
    if (problems.length) {
      return {
        ok: false,
        stage: CONTACT,
        status: 'stale',
        reason: 'stale_approval',
        message: `La aprobación del contact caducó: cambió ${problems.join(', ')}. Regenerá la hoja si hace falta, mostrala de nuevo y aprobá otra vez.`
      };
    }
    return { ok: true, stage: CONTACT, status: 'ok', approval, contact };
  }

  if (stage === DRAFT) {
    const data = readApprovals(project);
    const approval = data.approvals[DRAFT];
    if (!approval) {
      return { ok: false, stage: DRAFT, status: 'missing', reason: 'no_approval', message: draftGateMessage(project) };
    }
    if (!approval.content) {
      return {
        ok: false,
        stage: DRAFT,
        status: 'stale',
        reason: 'legacy_approval',
        message: 'La aprobación del draft es de un formato anterior (sin identidad de contenido separada). Volvé a mostrarlo y aprobarlo.'
      };
    }
    const ctx = draftContext(project, opts);
    if (!ctx.ok) {
      return { ok: false, stage: DRAFT, status: 'stale', reason: ctx.kind, message: `${ctx.message} La aprobación del draft quedó sin efecto.` };
    }
    const problems = [];
    if (approval.content.visual_hash !== currentVisualHash(project)) problems.push('contenido visual (scene/, assets/, config o timeline)');
    if (!approval.content.frames
      || approval.content.frames.render_key !== ctx.frames.render_key
      || approval.content.frames.list_hash !== ctx.frames.list_hash) problems.push('frames del draft');
    if (!sameAudio(approval.content.audio, ctx.audio)) problems.push('mezcla de audio');
    if (!approval.reviewed_artifact || approval.reviewed_artifact.sha1 !== ctx.artifact.sha1) problems.push('archivo del draft (MP4 revisado)');
    // Los parámetros de compresión del master NO se comparan: no forman parte
    // del contenido aprobado. El master puede usar su propio perfil técnico.
    if (problems.length) {
      return {
        ok: false,
        stage: DRAFT,
        status: 'stale',
        reason: 'stale_approval',
        message: `La aprobación del draft caducó: cambió ${problems.join(', ')}. Mostrá el draft vigente al usuario y aprobalo de nuevo.`
      };
    }
    return { ok: true, stage: DRAFT, status: 'ok', approval, context: ctx };
  }

  throw new Error(`Etapa inválida para checkStage: ${stage}`);
}

function checkRenderGate(project, profile) {
  if (profile === EXPLORE) return { ok: true, stage: EXPLORE, status: 'ok' };
  if (profile === DRAFT) {
    const contact = checkStage(project, CONTACT);
    if (!contact.ok) return { ...contact, stage: DRAFT, blockedBy: CONTACT };
    return { ok: true, stage: DRAFT, status: 'ok', contact };
  }
  if (profile === MASTER) {
    const contact = checkStage(project, CONTACT);
    if (!contact.ok) return { ...contact, stage: MASTER, blockedBy: CONTACT };
    const draft = checkStage(project, DRAFT);
    if (!draft.ok) return { ...draft, stage: MASTER, blockedBy: DRAFT };
    return { ok: true, stage: MASTER, status: 'ok', draft };
  }
  return { ok: false, stage: profile, status: 'blocked', message: `No se puede renderizar el perfil ${profile} con gates.` };
}

function checkEncodeGate(project, profile, opts = {}) {
  const contact = checkStage(project, CONTACT);
  if (!contact.ok) return { ...contact, stage: profile, blockedBy: CONTACT };
  if (profile === DRAFT) return { ok: true, stage: DRAFT, status: 'ok', contact };
  if (profile === MASTER) {
    // Verifica el contenido aprobado (visual, frames, mezcla y MP4 revisado).
    // `opts.audio` permite validar la mezcla efectivamente resuelta para el
    // encode (incluido un override --audio) contra la aprobada en el draft.
    // Los parámetros de encode del master son libres.
    const draft = checkStage(project, DRAFT, opts);
    if (!draft.ok) return { ...draft, stage: MASTER, blockedBy: DRAFT };
    return { ok: true, stage: MASTER, status: 'ok', contact, draft };
  }
  return { ok: false, stage: profile, status: 'blocked', message: `Perfil de encode no soportado: ${profile}` };
}

// ---------------------------------------------------------------------------
// Resolución de perfiles
// ---------------------------------------------------------------------------

const RENDER_PROFILES = [DRAFT, MASTER, EXPLORE];

function resolveRenderProfile(project, opts) {
  const explicit = opts.explicit || null;
  const scale = Number(opts.scale);
  const format = opts.format === 'jpg' ? 'jpeg' : opts.format;
  const outDir = path.resolve(opts.outDir);
  const nativeOut = path.resolve(project.outDir);

  if (explicit) {
    if (!RENDER_PROFILES.includes(explicit)) {
      throw new Error(`--profile inválido: ${explicit}. En render.js usá draft, master o explore.`);
    }
    if (explicit === MASTER) {
      if (scale !== 1) throw new Error('Perfil master exige escala nativa (--scale 1).');
      if (format !== 'png') throw new Error('Perfil master exige --format png.');
      if (outDir !== nativeOut) {
        throw new Error(`Perfil master escribe en ${projectRel(project, nativeOut)}; --out no puede apuntar a otro directorio.`);
      }
    }
    if (explicit === DRAFT) {
      if (scale >= 1) throw new Error('Perfil draft exige resolución de revisión (--scale < 1). Para resolución nativa usá --profile master.');
      if (outDir === nativeOut) throw new Error('Perfil draft no puede escribir en el directorio de frames final.');
      if (format !== 'jpeg' && format !== 'png') throw new Error(`Formato no soportado para draft: ${format}.`);
    }
    if (explicit === EXPLORE && scale >= 1) {
      throw new Error('Perfil explore exige --scale < 1. La resolución nativa es el stage master.');
    }
    return explicit;
  }

  if (scale < 1) return DRAFT;
  if (format === 'png' && outDir === nativeOut) return MASTER;
  throw new Error([
    'Perfil ambiguo: no puedo decidir si es draft o master.',
    `  scale=${scale} · format=${format} · out=${projectRel(project, outDir)}`,
    'Indicá --profile draft, --profile master o --profile explore.'
  ].join('\n'));
}

function resolveEncodeProfile(project, opts) {
  const explicit = opts.explicit || null;
  const framesDir = path.resolve(opts.framesDir);
  const inferred = inferManifestProfile(project, framesDir, opts.manifest);
  if (explicit) {
    if (explicit !== DRAFT && explicit !== MASTER) {
      throw new Error(`--profile inválido para encode: ${explicit}. Usá draft o master.`);
    }
    if (inferred && inferred !== explicit) {
      throw new Error(`--profile ${explicit} no coincide con los frames de ${projectRel(project, framesDir)} (perfil ${inferred}).`);
    }
    return explicit;
  }
  if (inferred === EXPLORE) {
    throw new Error('Los frames son de exploración y no se pueden encodear como draft/master. Generá un draft con --profile draft.');
  }
  if (!inferred) {
    throw new Error('No pude inferir el perfil de encode a partir de los frames. Indicá --profile draft o --profile master.');
  }
  return inferred;
}

// ---------------------------------------------------------------------------
// Registro de aprobaciones (escritura)
// ---------------------------------------------------------------------------

function approveContact(project, opts = {}) {
  const contact = inspectContact(project);
  if (!contact.ok) return { ok: false, message: contact.message };
  const data = readApprovals(project);
  const sheetFile = path.join(contact.paths.root, contact.manifest.sheet.file);
  const record = {
    stage: CONTACT,
    approved_at: new Date().toISOString(),
    profile: CONTACT,
    note: opts.note || null,
    visual_hash: contact.manifest.visual_hash,
    render_key: contact.manifest.render_key,
    artifact: {
      kind: 'contact_sheet',
      path: projectRel(project, sheetFile),
      sha1: contact.manifest.sheet.sha1,
      bytes: contact.manifest.sheet.bytes || null,
      plans_count: contact.manifest.plans.length,
      plans: contact.manifest.plans.map(plan => ({ file: plan.file, frame: plan.frame, sha1: plan.sha1 })),
      frames_identity: contact.frames_identity,
      fingerprint: contact.fingerprint
    }
  };
  data.approvals[CONTACT] = record;
  writeApprovals(project, data);
  return { ok: true, record };
}

function approveDraft(project, opts = {}) {
  const contact = checkStage(project, CONTACT);
  if (!contact.ok) {
    return { ok: false, message: `Antes de aprobar el draft hace falta una aprobación vigente de contact. ${contact.message}` };
  }
  const ctx = draftContext(project, opts);
  if (!ctx.ok) return { ok: false, message: ctx.message };
  const data = readApprovals(project);
  const record = {
    stage: DRAFT,
    approved_at: new Date().toISOString(),
    profile: DRAFT,
    note: opts.note || null,
    content: {
      visual_hash: currentVisualHash(project),
      fps: Number(project.fps),
      duration_sec: Number(project.duration),
      frames: ctx.frames,
      audio: ctx.audio
    },
    reviewed_artifact: {
      kind: 'video',
      path: ctx.artifact.rel,
      sha1: ctx.artifact.sha1,
      bytes: ctx.artifact.bytes,
      // Parámetros técnicos del draft revisado: informativos. No condicionan
      // el perfil de encode del master.
      encode: ctx.encode
    }
  };
  record.content_hash = contentHash(record.content);
  data.approvals[DRAFT] = record;
  writeApprovals(project, data);
  return { ok: true, record, context: ctx };
}

// ---------------------------------------------------------------------------
// presentación
// ---------------------------------------------------------------------------

function summarizeApproval(record) {
  if (!record) return 'sin aprobación';
  return `${record.stage} · ${record.approved_at}`;
}

module.exports = {
  APPROVAL_VERSION,
  CONTACT,
  DRAFT,
  MASTER,
  EXPLORE,
  CONTACT_SELECTION_CLI,
  CONTACT_SELECTION_CONFIG,
  CONTACT_SELECTION_AUTO,
  CONTACT_SELECTION_DEFAULT,
  RENDER_PROFILES,
  approvalPath,
  readApprovals,
  revokeApproval,
  approvalFrames,
  framesIdentityHash,
  contactPaths,
  contactFingerprint,
  inspectContact,
  inspectFrames,
  inferManifestProfile,
  framesIdentity,
  frameExt,
  frameName,
  draftCandidates,
  resolveAudio,
  sameAudio,
  encodeParams,
  contentHash,
  encodeRegistryPath,
  readEncodes,
  recordEncode,
  draftContext,
  checkStage,
  checkRenderGate,
  checkEncodeGate,
  resolveRenderProfile,
  resolveEncodeProfile,
  approveContact,
  approveDraft,
  contactGateMessage,
  draftGateMessage,
  summarizeApproval,
  sha1File,
  sha1Text,
  projectRel,
  cliProjectPath
};
