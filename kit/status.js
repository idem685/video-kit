#!/usr/bin/env node
/**
 * status.js — estado consolidado de una producción (solo lectura estricta).
 *
 * Uso:
 *   node kit/status.js --project projects/<slug> [--json] [--no-hash]
 *
 * No escribe archivos, no llama startRun, no crea directorios, no corrige
 * manifiestos ni approvals y no ejecuta render/encode/qc/lint. Reutiliza las
 * reglas y funciones de kit/approval.js; nunca infiere aprobación desde
 * PROJECT.md, MP4 sueltos, frames o runs.jsonl.
 *
 * Exit: 0 si pudo analizar el proyecto (aunque haya bloqueos/pendientes);
 * 1 si faltan argumentos o project.json no existe / es inválido.
 */
const fs = require('fs');
const path = require('path');
const { arg, flag, loadProject } = require('./project');
const approval = require('./approval');

const STATUS = Object.freeze({
  APPROVED: 'approved',
  NOT_APPROVED: 'not_approved',
  PENDING: 'pending',
  INVALID: 'invalid',
  STALE: 'stale',
  INCOMPLETE: 'incomplete',
  NOT_VERIFIABLE: 'not_verifiable',
  MISSING: 'missing'
});

function normalizeRel(value) {
  return String(value === undefined || value === null ? '' : value).replace(/\\/g, '/');
}

function safeReadJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    return null;
  }
}

function isPlainObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function samePath(a, b) {
  if (!a || !b) return false;
  return path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
}

function walkFiles(rootDir, filter, out = []) {
  if (!fs.existsSync(rootDir)) return out;
  let entries;
  try {
    entries = fs.readdirSync(rootDir, { withFileTypes: true });
  } catch {
    return out;
  }
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    const full = path.join(rootDir, entry.name);
    if (entry.isDirectory()) walkFiles(full, filter, out);
    else if (entry.isFile() && filter(full)) out.push(full);
  }
  return out;
}

function mapInspectReason(reason) {
  switch (reason) {
    case 'missing':
    case 'missing_frames':
      return STATUS.MISSING;
    case 'no_approval':
      return STATUS.NOT_APPROVED;
    case 'incomplete_frames':
      return STATUS.INCOMPLETE;
    case 'stale_visual':
    case 'stale_capture':
    case 'stale_plans':
    case 'stale_approval':
      return STATUS.STALE;
    case 'invalid':
    case 'invalid_manifest':
    case 'artifact_changed':
    case 'profile_mismatch':
    case 'legacy_approval':
      return STATUS.INVALID;
    default:
      return STATUS.INVALID;
  }
}

function main() {
  const projectArgValue = arg('project', null);
  if (!projectArgValue) {
    console.error('Uso: node kit/status.js --project projects/<slug> [--json] [--no-hash]');
    process.exit(1);
  }
  const jsonOutput = flag('json', false);
  const noHash = flag('no-hash', false);

  let project;
  try {
    project = loadProject();
  } catch (error) {
    console.error(error && error.message ? error.message : String(error));
    process.exit(1);
  }

  const config = project.config || {};
  const sha1Cache = new Map();
  function currentSha1(file) {
    if (noHash) return null;
    const key = path.resolve(file);
    if (!sha1Cache.has(key)) {
      try {
        sha1Cache.set(key, fs.existsSync(key) && fs.statSync(key).isFile() ? approval.sha1File(key) : null);
      } catch {
        sha1Cache.set(key, null);
      }
    }
    return sha1Cache.get(key);
  }
  function statSafe(file) {
    try {
      const stat = fs.statSync(file);
      if (!stat.isFile()) return null;
      return { bytes: stat.size, mtimeMs: stat.mtimeMs };
    } catch {
      return null;
    }
  }
  function relOf(abs) {
    return normalizeRel(approval.projectRel(project, abs));
  }
  function cliPath() {
    return approval.cliProjectPath(project);
  }

  // -------------------------------------------------------------------------
  // Tipo de producción A/B/C/new (solo lectura)
  // -------------------------------------------------------------------------
  function detectType() {
    const rendersDir = path.join(project.dir, 'renders');
    const approvalFile = approval.approvalPath(project);
    const contactPaths = approval.contactPaths(project);
    const encodeRegistry = approval.encodeRegistryPath(project);
    const framesRoot = project.outDir;
    const qcDir = project.qcDir;
    const deliveryDir = project.deliveryDir;
    let kitEvidence = false;
    let legacyEvidence = false;
    let customEvidence = false;

    if (fs.existsSync(approvalFile)) {
      const appr = safeReadJson(approvalFile);
      if (appr && appr.version === approval.APPROVAL_VERSION && isPlainObject(appr.approvals)) kitEvidence = true;
      else legacyEvidence = true;
    }
    if (fs.existsSync(contactPaths.manifest)) {
      const manifest = safeReadJson(contactPaths.manifest);
      if (manifest && manifest.profile === approval.CONTACT && manifest.visual_hash && manifest.render_key) kitEvidence = true;
      else legacyEvidence = true;
    } else if (fs.existsSync(contactPaths.root)) {
      const hasPlans = fs.readdirSync(contactPaths.root).some(name => /^plan_\d+_.*\.png$/.test(name) || name === 'plan_contact_sheet.png');
      if (hasPlans) legacyEvidence = true;
    }

    if (fs.existsSync(framesRoot)) {
      const checkDir = dir => {
        const manifestPath = path.join(dir, '.render_manifest.json');
        if (fs.existsSync(manifestPath)) {
          const manifest = safeReadJson(manifestPath);
          if (manifest && manifest.render_key && manifest.visual_hash) kitEvidence = true;
          else legacyEvidence = true;
        }
        const entries = fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }) : [];
        if (entries.some(entry => entry.isFile() && /^f_\d{5}\.(png|jpg|jpeg)$/i.test(entry.name))) {
          if (!fs.existsSync(manifestPath)) legacyEvidence = true;
        }
        for (const entry of entries) {
          if (!entry.isDirectory()) continue;
          if (entry.name.startsWith('draft_') || entry.name.startsWith('explore_')) {
            checkDir(path.join(dir, entry.name));
          } else if (entry.name.startsWith('frames_') || /^v\d+/i.test(entry.name)) {
            customEvidence = true;
          }
        }
      };
      checkDir(framesRoot);
    }

    if (fs.existsSync(encodeRegistry)) {
      const registry = safeReadJson(encodeRegistry);
      if (registry && Array.isArray(registry.entries)) kitEvidence = true;
      else legacyEvidence = true;
    }
    if (fs.existsSync(qcDir)) {
      const entries = fs.readdirSync(qcDir);
      if (entries.some(name => /^qc_.*\.json$/i.test(name))) kitEvidence = true;
    }
    if (fs.existsSync(deliveryDir)) {
      const mp4s = walkFiles(deliveryDir, file => /\.mp4$/i.test(file));
      const registry = safeReadJson(encodeRegistry);
      const entries = registry && Array.isArray(registry.entries) ? registry.entries : [];
      const registeredOuts = new Set(entries.map(entry => normalizeRel(entry && entry.out)));
      for (const mp4 of mp4s) {
        const rel = relOf(mp4);
        if (!registeredOuts.has(rel)) customEvidence = true;
      }
      const otherFiles = fs.readdirSync(deliveryDir).filter(name => /\.(md|txt)$/i.test(name));
      if (otherFiles.length) customEvidence = true;
    }

    if (kitEvidence) return 'A';
    if (legacyEvidence) return 'B';
    if (customEvidence) return 'C';
    return 'new';
  }

  const type = detectType();

  // -------------------------------------------------------------------------
  // Contact
  // -------------------------------------------------------------------------
  const contactInspect = approval.inspectContact(project);
  const contactCheck = approval.checkStage(project, approval.CONTACT);
  const contactManifestRaw = safeReadJson(approval.contactPaths(project).manifest);
  let contactStatus;
  let contactReason = null;
  let contactMessage = null;
  if (contactCheck.ok) {
    contactStatus = STATUS.APPROVED;
  } else if (contactInspect.ok) {
    contactStatus = contactCheck.reason === 'no_approval' ? STATUS.NOT_APPROVED : mapInspectReason(contactCheck.reason || contactCheck.status);
    contactReason = contactCheck.reason || contactCheck.status || null;
    contactMessage = contactCheck.message || null;
  } else {
    contactStatus = mapInspectReason(contactInspect.reason);
    contactReason = contactInspect.reason || null;
    contactMessage = contactInspect.message || null;
  }
  const contactSelectionSource = contactInspect.ok
    ? (contactInspect.manifest.selection_source || approval.CONTACT_SELECTION_CONFIG)
    : (contactManifestRaw && contactManifestRaw.selection_source ? contactManifestRaw.selection_source : null);
  const contactReport = {
    status: contactStatus,
    reason: contactReason,
    message: contactMessage,
    approved: contactCheck.ok,
    approved_at: contactCheck.ok ? (contactCheck.approval.approved_at || null) : null,
    selection_source: contactSelectionSource,
    selector_version: contactInspect.ok
      ? (contactInspect.manifest.selector_version !== undefined ? contactInspect.manifest.selector_version : null)
      : (contactManifestRaw && contactManifestRaw.selector_version !== undefined ? contactManifestRaw.selector_version : null),
    max_auto_plans: contactInspect.ok
      ? (contactInspect.manifest.max_auto_plans !== undefined ? contactInspect.manifest.max_auto_plans : null)
      : (contactManifestRaw && contactManifestRaw.max_auto_plans !== undefined ? contactManifestRaw.max_auto_plans : null),
    sheet: contactInspect.ok && contactInspect.manifest.sheet
      ? {
        path: relOf(path.join(contactInspect.paths.root, contactInspect.manifest.sheet.file)),
        sha1: contactInspect.manifest.sheet.sha1 || null,
        bytes: contactInspect.manifest.sheet.bytes || null,
        plans_count: Array.isArray(contactInspect.manifest.plans) ? contactInspect.manifest.plans.length : 0
      }
      : null
  };

  // -------------------------------------------------------------------------
  // Cobertura de frames helper
  // -------------------------------------------------------------------------
  function coverageForDir(dir, expectedProfile) {
    if (!dir) {
      return { dir: null, present: 0, listed: 0, expected: project.frames, complete: false, reason: 'missing_frames', message: 'No hay directorio de frames.' };
    }
    const manifestPath = path.join(dir, '.render_manifest.json');
    const manifest = safeReadJson(manifestPath);
    if (!manifest) {
      return { dir: relOf(dir), present: 0, listed: 0, expected: project.frames, complete: false, reason: 'missing_frames', message: `No hay manifiesto en ${relOf(dir)}.` };
    }
    const listed = Array.isArray(manifest.frames) ? manifest.frames.length : 0;
    const inspected = approval.inspectFrames(project, dir, expectedProfile);
    if (inspected.ok) {
      return {
        dir: relOf(dir),
        present: inspected.identity.count,
        listed,
        expected: project.frames,
        complete: true,
        reason: null,
        message: null,
        manifest_profile: manifest.profile || null
      };
    }
    let present = 0;
    if (Array.isArray(manifest.frames)) {
      const ext = manifest.format === 'jpeg' ? 'jpg' : 'png';
      for (const name of manifest.frames) {
        if (typeof name !== 'string' || !new RegExp(`^f_\\d{5}\\.${ext}$`).test(name)) continue;
        try {
          if (fs.statSync(path.join(dir, name)).size > 0) present++;
        } catch {}
      }
    }
    return {
      dir: relOf(dir),
      present,
      listed,
      expected: project.frames,
      complete: false,
      reason: inspected.reason,
      message: inspected.message,
      manifest_profile: manifest.profile || null
    };
  }

  function latestDraftDir() {
    const candidates = approval.draftCandidates(project);
    if (!candidates.length) return null;
    const withMtime = candidates.map(dir => {
      let mtime = 0;
      try { mtime = fs.statSync(path.join(dir, '.render_manifest.json')).mtimeMs; } catch {}
      return { dir, mtime };
    });
    withMtime.sort((a, b) => a.mtime - b.mtime || String(a.dir).localeCompare(String(b.dir)));
    return withMtime[withMtime.length - 1].dir;
  }

  // -------------------------------------------------------------------------
  // Draft
  // -------------------------------------------------------------------------
  const draftDir = latestDraftDir();
  const draftFrames = coverageForDir(draftDir, approval.DRAFT);
  const draftCheck = approval.checkStage(project, approval.DRAFT);
  const draftCtx = approval.draftContext(project, {});
  let draftStatus;
  let draftReason = null;
  let draftMessage = null;
  if (draftCheck.ok) {
    draftStatus = STATUS.APPROVED;
  } else if (draftCtx.ok) {
    if (draftCheck.reason === 'no_approval') {
      draftStatus = STATUS.NOT_APPROVED;
    } else {
      draftStatus = mapInspectReason(draftCheck.reason || draftCheck.status);
    }
    draftReason = draftCheck.reason || null;
    draftMessage = draftCheck.message || null;
  } else {
    draftReason = draftCtx.kind || draftFrames.reason || null;
    draftMessage = draftCtx.message || draftFrames.message || null;
    if (draftCtx.kind === 'audio') {
      draftStatus = STATUS.STALE;
    } else if (draftCtx.kind === 'video') {
      if (/No hay un MP4 de draft encodado/i.test(draftCtx.message || '')) draftStatus = STATUS.PENDING;
      else draftStatus = STATUS.INVALID;
    } else if (!draftDir) {
      draftStatus = draftFrames.reason === 'missing_frames' ? STATUS.MISSING : mapInspectReason(draftFrames.reason);
      // Sin frames de draft todavía: etapa pendiente/missing.
    } else {
      draftStatus = mapInspectReason(draftFrames.reason);
      if (draftFrames.reason === 'missing_frames') draftStatus = STATUS.PENDING;
    }
  }
  const draftApprovalRecord = draftCheck.ok ? draftCheck.approval : null;
  const draftReport = {
    status: draftStatus,
    reason: draftReason,
    message: draftMessage,
    approved: draftCheck.ok,
    approved_at: draftApprovalRecord ? (draftApprovalRecord.approved_at || null) : null,
    frames: draftFrames,
    frames_dir: draftCtx.ok ? relOf(draftCtx.frames_dir) : (draftDir ? relOf(draftDir) : null),
    reviewed_artifact: draftApprovalRecord && draftApprovalRecord.reviewed_artifact
      ? {
        path: draftApprovalRecord.reviewed_artifact.path || null,
        sha1: draftApprovalRecord.reviewed_artifact.sha1 || null,
        bytes: draftApprovalRecord.reviewed_artifact.bytes || null
      }
      : null,
    audio: draftApprovalRecord && draftApprovalRecord.content
      ? (draftApprovalRecord.content.audio || null)
      : (draftCtx.ok ? draftCtx.audio : null)
  };

  // -------------------------------------------------------------------------
  // Encodes y master
  // -------------------------------------------------------------------------
  const registryPath = approval.encodeRegistryPath(project);
  const registryRaw = safeReadJson(registryPath);
  const registryPresent = fs.existsSync(registryPath);
  const registryValidStructure = !registryPresent
    ? true
    : Boolean(registryRaw && Array.isArray(registryRaw.entries));
  const registryEntries = registryValidStructure && registryPresent
    ? (approval.readEncodes(project).entries || [])
    : [];

  function verifyEncodeEntry(entry) {
    const outRel = normalizeRel(entry && entry.out);
    const abs = path.resolve(project.dir, outRel);
    const stat = statSafe(abs);
    const exists = Boolean(stat);
    const bytes = stat ? stat.bytes : null;
    const artifact = entry && isPlainObject(entry.artifact) ? entry.artifact : null;
    const registeredSha1 = artifact && typeof artifact.sha1 === 'string' ? artifact.sha1 : null;
    const registeredBytes = artifact && Number.isFinite(Number(artifact.bytes)) ? Number(artifact.bytes) : null;
    const bytesMatch = exists ? (registeredBytes === null ? null : registeredBytes === bytes) : null;
    let sha1Match = null;
    let status;
    if (!exists) {
      status = STATUS.MISSING;
    } else if (noHash) {
      status = bytesMatch === false ? STATUS.INVALID : STATUS.NOT_VERIFIABLE;
    } else {
      const actualSha1 = currentSha1(abs);
      sha1Match = registeredSha1 !== null && actualSha1 !== null && registeredSha1 === actualSha1;
      status = (sha1Match && bytesMatch !== false) ? STATUS.APPROVED : STATUS.INVALID;
    }
    return {
      out: outRel,
      exists,
      bytes,
      profile: entry && entry.profile ? entry.profile : null,
      operation: entry && entry.operation ? entry.operation : 'encode',
      visual_hash: entry && entry.visual_hash ? entry.visual_hash : null,
      frames_render_key: entry && entry.frames_render_key ? entry.frames_render_key : null,
      frames_list_hash: entry && entry.frames_list_hash ? entry.frames_list_hash : null,
      created_at: entry && entry.created_at ? entry.created_at : null,
      artifact_sha1: registeredSha1,
      artifact_bytes: registeredBytes,
      sha1_match: sha1Match,
      bytes_match: bytesMatch,
      verified: status === STATUS.APPROVED,
      status,
      source_video: entry && entry.source_video ? entry.source_video : null
    };
  }

  const entriesByOut = new Map();
  for (const entry of registryEntries) {
    if (!entry || typeof entry.out !== 'string') continue;
    entriesByOut.set(normalizeRel(entry.out), entry);
  }
  const verifiedEntries = registryEntries
    .filter(entry => entry && typeof entry.out === 'string')
    .map(verifyEncodeEntry);

  const canonicalRel = relOf(project.videoPath);
  const canonicalAbs = path.resolve(project.videoPath);
  const canonicalStat = statSafe(canonicalAbs);
  const canonicalExists = Boolean(canonicalStat);
  const canonicalBytes = canonicalStat ? canonicalStat.bytes : null;
  const canonicalSha1 = canonicalExists ? currentSha1(canonicalAbs) : null;
  const canonicalMasterEntry = entriesByOut.get(canonicalRel) || null;
  const canonicalMasterVerified = canonicalMasterEntry && canonicalMasterEntry.profile === approval.MASTER
    ? verifyEncodeEntry(canonicalMasterEntry)
    : null;
  const draftVisualHash = draftApprovalRecord && draftApprovalRecord.content
    ? (draftApprovalRecord.content.visual_hash || null)
    : null;
  const masterVisualHash = canonicalMasterVerified ? canonicalMasterVerified.visual_hash : null;
  const visualHashMatchesDraft = Boolean(draftVisualHash && masterVisualHash && draftVisualHash === masterVisualHash);

  const masterCoverage = coverageForDir(project.outDir, approval.MASTER);

  // -------------------------------------------------------------------------
  // QC
  // -------------------------------------------------------------------------
  const qcDir = project.qcDir;
  const qcFiles = walkFiles(qcDir, file => /\.json$/i.test(file) && /^qc_.*\.json$/i.test(path.basename(file)));
  const qcReports = qcFiles.map(file => {
    let stat = null;
    try { stat = fs.statSync(file); } catch {}
    const data = safeReadJson(file);
    if (!data || typeof data !== 'object') {
      return { file, rel: relOf(file), mtimeMs: stat ? stat.mtimeMs : 0, invalid: true, data: null };
    }
    const videoRel = typeof data.video === 'string' ? data.video : null;
    const videoAbs = videoRel ? path.resolve(project.dir, videoRel) : null;
    const identity = isPlainObject(data.identity) ? data.identity : {};
    return {
      file,
      rel: relOf(file),
      mtimeMs: stat ? stat.mtimeMs : 0,
      invalid: false,
      data,
      videoRel,
      videoAbs,
      reportSha1: typeof identity.sha1 === 'string' ? identity.sha1 : (typeof data.sha1 === 'string' ? data.sha1 : null),
      reportBytes: Number.isFinite(Number(identity.size_bytes)) ? Number(identity.size_bytes) : (Number.isFinite(Number(data.size_bytes)) ? Number(data.size_bytes) : null),
      reportVideoPath: typeof identity.video_path === 'string' ? path.resolve(identity.video_path) : videoAbs,
      validationStatus: typeof data.validation_status === 'string' ? data.validation_status : null,
      mode: data.mode || null
    };
  }).sort((a, b) => a.mtimeMs - b.mtimeMs || a.rel.localeCompare(b.rel));

  function evaluateQcReport(report) {
    if (!report || report.invalid) {
      return { status: STATUS.INVALID, validation_status: null, identity_match: null, current: false, message: 'Reporte QC inválido.' };
    }
    if (!report.videoAbs || !fs.existsSync(report.videoAbs)) {
      return {
        status: STATUS.MISSING,
        validation_status: report.validationStatus,
        identity_match: false,
        current: false,
        message: 'El video referenciado por el QC no existe.'
      };
    }
    const stat = statSafe(report.videoAbs);
    if (!stat) {
      return { status: STATUS.MISSING, validation_status: report.validationStatus, identity_match: false, current: false, message: 'El video referenciado por el QC no es un archivo.' };
    }
    if (noHash) {
      return {
        status: STATUS.NOT_VERIFIABLE,
        validation_status: report.validationStatus,
        identity_match: null,
        current: false,
        message: 'Verificación de identidad omitida por --no-hash.'
      };
    }
    const actualSha1 = currentSha1(report.videoAbs);
    const bytesMatch = report.reportBytes === null ? true : report.reportBytes === stat.bytes;
    const pathMatches = report.reportVideoPath ? samePath(report.reportVideoPath, report.videoAbs) : true;
    const identityMatch = Boolean(report.reportSha1 && actualSha1 && report.reportSha1 === actualSha1 && bytesMatch && pathMatches);
    if (!identityMatch) {
      return {
        status: STATUS.STALE,
        validation_status: report.validationStatus,
        identity_match: false,
        current: false,
        message: 'La identidad actual del video no coincide con identity del reporte QC (archivo alterado o ruta distinta).'
      };
    }
    let status;
    if (report.validationStatus === 'validated') status = STATUS.APPROVED;
    else if (report.validationStatus === 'partial') status = STATUS.PENDING;
    else if (report.validationStatus === 'failed') status = STATUS.INVALID;
    else if (report.validationStatus === 'not_validated') status = STATUS.NOT_VERIFIABLE;
    else status = STATUS.NOT_VERIFIABLE;
    return {
      status,
      validation_status: report.validationStatus,
      identity_match: true,
      current: true,
      message: null
    };
  }

  const canonicalQcReports = qcReports.filter(report => report.videoAbs && samePath(report.videoAbs, canonicalAbs));
  const latestCanonicalQc = canonicalQcReports.length ? canonicalQcReports[canonicalQcReports.length - 1] : null;
  const latestQcOverall = qcReports.length ? qcReports[qcReports.length - 1] : null;
  const selectedQc = latestCanonicalQc || latestQcOverall;
  const selectedQcEval = selectedQc
    ? evaluateQcReport(selectedQc)
    : { status: STATUS.MISSING, validation_status: null, identity_match: null, current: false, message: 'No hay reporte QC.' };
  const canonicalQcEval = latestCanonicalQc
    ? evaluateQcReport(latestCanonicalQc)
    : { status: STATUS.MISSING, validation_status: null, identity_match: null, current: false, message: 'No hay reporte QC para el master canónico.' };
  const qcReport = {
    status: selectedQcEval.status,
    validation_status: selectedQcEval.validation_status,
    current: selectedQcEval.current,
    identity_match: selectedQcEval.identity_match,
    message: selectedQcEval.message,
    path: selectedQc ? selectedQc.rel : null,
    video: selectedQc ? selectedQc.videoRel : null,
    mode: selectedQc ? selectedQc.mode : null,
    loudness: selectedQc && selectedQc.data && isPlainObject(selectedQc.data.measurements) && isPlainObject(selectedQc.data.measurements.loudness)
      ? {
        status: selectedQc.data.measurements.loudness.status || null,
        reused: selectedQc.data.measurements.loudness.reused === true,
        lufs: selectedQc.data.measurements.loudness.lufs ?? null,
        true_peak_dbfs: selectedQc.data.measurements.loudness.true_peak_dbfs ?? null
      }
      : null,
    canonical: latestCanonicalQc
      ? {
        path: latestCanonicalQc.rel,
        status: canonicalQcEval.status,
        validation_status: canonicalQcEval.validation_status,
        current: canonicalQcEval.current,
        identity_match: canonicalQcEval.identity_match
      }
      : null
  };

  // -------------------------------------------------------------------------
  // Audio mix
  // -------------------------------------------------------------------------
  const audioMixConfig = isPlainObject(config.audio) && typeof config.audio.mix === 'string' ? config.audio.mix.trim() : '';
  let audioMixReport;
  if (!audioMixConfig) {
    audioMixReport = { configured: false, path: null, exists: false, bytes: null, sha1: null, matches_approved_draft: null, status: STATUS.PENDING };
  } else {
    const rel = normalizeRel(audioMixConfig);
    const abs = path.resolve(project.dir, rel);
    const stat = statSafe(abs);
    if (!stat) {
      audioMixReport = { configured: true, path: rel, exists: false, bytes: null, sha1: null, matches_approved_draft: null, status: STATUS.MISSING };
    } else if (noHash) {
      audioMixReport = { configured: true, path: rel, exists: true, bytes: stat.bytes, sha1: null, matches_approved_draft: null, status: STATUS.NOT_VERIFIABLE };
    } else {
      const resolved = approval.resolveAudio(project, rel);
      const audioInfo = resolved && !resolved.missing ? resolved : null;
      let matches = null;
      if (draftApprovalRecord && draftApprovalRecord.content) {
        matches = approval.sameAudio(
          audioInfo ? { rel: audioInfo.rel, sha1: audioInfo.sha1, bytes: audioInfo.bytes } : null,
          draftApprovalRecord.content.audio || null
        );
      }
      let status;
      if (!audioInfo) status = STATUS.MISSING;
      else if (!draftApprovalRecord || !draftCheck.ok) status = STATUS.PENDING;
      else if (matches === true) status = STATUS.APPROVED;
      else status = STATUS.STALE;
      audioMixReport = {
        configured: true,
        path: rel,
        exists: true,
        bytes: audioInfo ? audioInfo.bytes : stat.bytes,
        sha1: audioInfo ? audioInfo.sha1 : null,
        matches_approved_draft: matches,
        status
      };
    }
  }

  // -------------------------------------------------------------------------
  // Delivery y alternos
  // -------------------------------------------------------------------------
  const deliveryIssues = [];
  if (!canonicalExists) deliveryIssues.push(`No existe el master canónico ${canonicalRel}.`);
  if (!canonicalMasterEntry) deliveryIssues.push(`No hay entrada profile="master" para ${canonicalRel} en .encodes.json.`);
  else {
    if (canonicalMasterVerified.status === STATUS.INVALID) deliveryIssues.push('La identidad (SHA1/bytes) del master canónico no coincide con la entrada registrada.');
    if (canonicalMasterVerified.status === STATUS.NOT_VERIFIABLE) deliveryIssues.push('Identidad del master no verificada por --no-hash.');
  }
  if (!draftCheck.ok) deliveryIssues.push('La aprobación de draft no está vigente.');
  if (canonicalMasterVerified && !visualHashMatchesDraft) deliveryIssues.push('visual_hash del master no coincide con el visual_hash aprobado en draft.');
  if (!canonicalQcEval.current || canonicalQcEval.identity_match !== true) deliveryIssues.push('No hay reporte QC vigente con identity.sha1 coincidente para el master canónico.');
  else {
    const hasProjectAudio = Boolean(audioMixConfig);
    const qcStatusOk = canonicalQcEval.validation_status === 'validated'
      || (canonicalQcEval.validation_status === 'partial' && !hasProjectAudio);
    if (!qcStatusOk) deliveryIssues.push(`El QC del master canónico no está validado (validation_status=${canonicalQcEval.validation_status}).`);
  }
  if (noHash) deliveryIssues.push('Verificación de entrega no concluyente por --no-hash.');
  const deliveryVerified = deliveryIssues.length === 0;

  const deliveryDir = project.deliveryDir;
  const alternates = [];
  if (fs.existsSync(deliveryDir)) {
    const mp4Files = walkFiles(deliveryDir, file => /\.mp4$/i.test(file));
    for (const file of mp4Files) {
      if (samePath(file, canonicalAbs)) continue;
      const rel = relOf(file);
      const entry = entriesByOut.get(rel) || null;
      let classification;
      if (entry && entry.profile === approval.DRAFT) classification = 'draft';
      else if (entry && entry.operation === 'mux') classification = 'mux_alternate';
      else if (entry && entry.profile === approval.MASTER) classification = 'master_alternate';
      else classification = 'unregistered';
      const info = entry ? verifyEncodeEntry(entry) : null;
      const stat = statSafe(file);
      alternates.push({
        path: rel,
        classification,
        bytes: stat ? stat.bytes : null,
        registered: Boolean(entry),
        profile: entry ? (entry.profile || null) : null,
        operation: entry ? (entry.operation || 'encode') : null,
        verified: info ? info.verified : null,
        status: info ? info.status : STATUS.NOT_VERIFIABLE
      });
    }
  }

  const deliveryReport = {
    canonical: canonicalRel,
    exists: canonicalExists,
    bytes: canonicalBytes,
    sha1: canonicalSha1,
    verified: deliveryVerified,
    draft_approved: draftCheck.ok,
    encode: {
      found: Boolean(canonicalMasterEntry),
      profile: canonicalMasterEntry ? (canonicalMasterEntry.profile || null) : null,
      operation: canonicalMasterEntry ? (canonicalMasterEntry.operation || 'encode') : null,
      sha1_match: canonicalMasterVerified ? canonicalMasterVerified.sha1_match : null,
      bytes_match: canonicalMasterVerified ? canonicalMasterVerified.bytes_match : null,
      verified: canonicalMasterVerified ? canonicalMasterVerified.verified : false,
      status: canonicalMasterVerified ? canonicalMasterVerified.status : STATUS.MISSING,
      visual_hash_match_draft: visualHashMatchesDraft
    },
    qc: {
      path: latestCanonicalQc ? latestCanonicalQc.rel : null,
      validation_status: canonicalQcEval.validation_status,
      identity_match: canonicalQcEval.identity_match,
      current: canonicalQcEval.current,
      status: canonicalQcEval.status
    },
    issues: deliveryIssues,
    alternates
  };

  // Master status final combinando evidencia y delivery
  let masterStatus;
  if (deliveryVerified) {
    masterStatus = STATUS.APPROVED;
  } else if (masterCoverage.reason && ['stale_visual', 'stale_capture'].includes(masterCoverage.reason)) {
    masterStatus = STATUS.STALE;
  } else if ((masterCoverage.reason && ['invalid_manifest', 'profile_mismatch'].includes(masterCoverage.reason)) || (canonicalMasterVerified && canonicalMasterVerified.status === STATUS.INVALID)) {
    masterStatus = STATUS.INVALID;
  } else if (!canonicalExists && !canonicalMasterEntry && !masterCoverage.complete && !draftCheck.ok) {
    masterStatus = STATUS.MISSING;
  } else if (noHash && canonicalExists) {
    masterStatus = STATUS.NOT_VERIFIABLE;
  } else if (!canonicalExists && !canonicalMasterEntry && masterCoverage.reason === 'missing_frames') {
    masterStatus = STATUS.MISSING;
  } else if (canonicalExists && canonicalMasterVerified && (canonicalMasterVerified.sha1_match === false || canonicalMasterVerified.status === STATUS.INVALID)) {
    masterStatus = STATUS.INVALID;
  } else if (canonicalExists && !canonicalMasterEntry) {
    masterStatus = STATUS.NOT_VERIFIABLE;
  } else if (draftCheck.ok && canonicalMasterVerified && canonicalMasterVerified.verified && !visualHashMatchesDraft) {
    masterStatus = STATUS.STALE;
  } else if (canonicalExists || canonicalMasterEntry || masterCoverage.complete) {
    masterStatus = STATUS.PENDING;
  } else {
    masterStatus = STATUS.MISSING;
  }
  const masterReport = {
    status: masterStatus,
    path: canonicalRel,
    exists: canonicalExists,
    frames: masterCoverage,
    encode: canonicalMasterVerified,
    approved: deliveryVerified
  };

  // -------------------------------------------------------------------------
  // Runs
  // -------------------------------------------------------------------------
  const runsPath = path.join(project.dir, 'renders', 'runs.jsonl');
  const runsReport = {
    path: 'renders/runs.jsonl',
    present: false,
    total_lines: 0,
    valid_lines: 0,
    corrupted_lines: 0,
    last_contact: null,
    last_render: null,
    last_encode: null,
    last_qc: null
  };
  if (fs.existsSync(runsPath)) {
    runsReport.present = true;
    let text = '';
    try { text = fs.readFileSync(runsPath, 'utf8'); } catch {}
    const lines = text.split(/\r?\n/).filter(line => line.trim() !== '');
    runsReport.total_lines = lines.length;
    for (const line of lines) {
      let record;
      try {
        record = JSON.parse(line);
      } catch {
        runsReport.corrupted_lines++;
        continue;
      }
      if (!isPlainObject(record)) {
        runsReport.corrupted_lines++;
        continue;
      }
      runsReport.valid_lines++;
      const summary = {
        ts: record.ts || null,
        run_id: record.run_id || null,
        script: record.script || null,
        status: record.status || null,
        exit_code: record.exit_code === undefined ? null : record.exit_code,
        error: record.error || null,
        wall_ms: record.wall_ms === undefined ? null : record.wall_ms,
        frames_total: record.frames_total === undefined ? null : record.frames_total,
        frames_cached: record.frames_cached === undefined ? null : record.frames_cached,
        frames_rendered: record.frames_rendered === undefined ? null : record.frames_rendered,
        workers: record.workers === undefined ? null : record.workers,
        scale: record.scale === undefined ? null : record.scale,
        format: record.format || null,
        encode_fps: record.encode_fps === undefined ? null : record.encode_fps,
        qc_passes: record.qc_passes === undefined ? null : record.qc_passes
      };
      if (record.script === 'contact') runsReport.last_contact = summary;
      else if (record.script === 'render') runsReport.last_render = summary;
      else if (record.script === 'encode') runsReport.last_encode = summary;
      else if (record.script === 'qc') runsReport.last_qc = summary;
    }
  }

  // -------------------------------------------------------------------------
  // Gates reutilizados (sin duplicar reglas)
  // -------------------------------------------------------------------------
  const gateAudioRel = audioMixConfig || null;
  const allowed = {
    render_draft: approval.checkRenderGate(project, approval.DRAFT).ok,
    encode_draft: approval.checkEncodeGate(project, approval.DRAFT, { audio: gateAudioRel }).ok,
    render_master: approval.checkRenderGate(project, approval.MASTER).ok,
    encode_master: approval.checkEncodeGate(project, approval.MASTER, { audio: gateAudioRel }).ok,
    mux: approval.checkStage(project, approval.DRAFT, { audio: gateAudioRel }).ok
  };

  // -------------------------------------------------------------------------
  // Bloqueos y próximo paso permitido
  // -------------------------------------------------------------------------
  const blockers = [];
  function addBlocker(stage, code, message) {
    blockers.push({ stage, code, message });
  }
  if (contactStatus !== STATUS.APPROVED) {
    addBlocker('contact', contactStatus, contactMessage || `Contact ${contactStatus}.`);
  }
  if (contactStatus === STATUS.APPROVED && draftStatus !== STATUS.APPROVED) {
    addBlocker('draft', draftStatus, draftMessage || `Draft ${draftStatus}.`);
  }
  if (draftStatus === STATUS.APPROVED && !deliveryVerified) {
    if (!masterCoverage.complete) addBlocker('master', masterCoverage.reason || masterStatus, masterCoverage.message || `Frames master ${masterCoverage.reason || 'incompletos'}.`);
    else if (!canonicalMasterEntry || (canonicalMasterVerified && !canonicalMasterVerified.verified)) {
      addBlocker('master', canonicalMasterVerified ? canonicalMasterVerified.status : STATUS.MISSING, 'El master canónico no coincide con una entrada master verificada en .encodes.json.');
    } else {
      for (const issue of deliveryIssues) addBlocker('delivery', STATUS.NOT_APPROVED, issue);
    }
  }

  let nextAllowed;
  if (contactStatus !== STATUS.APPROVED) {
    if (contactInspect.ok) {
      nextAllowed = {
        operation: 'approve',
        command: `node kit/approve.js --project ${cliPath()} --stage contact`,
        requires_human: true,
        reason: 'La hoja de contactos está vigente: mostrar al usuario y pedir aprobación explícita antes de registrar.'
      };
    } else {
      nextAllowed = {
        operation: 'contact',
        command: `node kit/contact.js --project ${cliPath()}`,
        requires_human: false,
        reason: contactMessage || 'Generar/regenerar la hoja de contactos.'
      };
    }
  } else if (draftStatus !== STATUS.APPROVED) {
    if (!draftFrames.complete) {
      nextAllowed = {
        operation: 'render',
        command: `node kit/render.js --project ${cliPath()} --profile draft --format jpeg`,
        requires_human: false,
        reason: draftFrames.message || 'Faltan frames del draft vigentes.'
      };
    } else if (!draftCtx.ok) {
      if (draftCtx.kind === 'audio' || draftCtx.kind === 'video') {
        nextAllowed = {
          operation: 'encode',
          command: `node kit/encode.js --project ${cliPath()} --profile draft --ext jpg`,
          requires_human: false,
          reason: draftCtx.message || 'Encodear el draft con los frames y mezcla vigentes.'
        };
      } else {
        nextAllowed = {
          operation: 'render',
          command: `node kit/render.js --project ${cliPath()} --profile draft --format jpeg`,
          requires_human: false,
          reason: draftCtx.message || 'Renderizar el draft.'
        };
      }
    } else {
      nextAllowed = {
        operation: 'approve',
        command: `node kit/approve.js --project ${cliPath()} --stage draft`,
        requires_human: true,
        reason: 'El draft está encodado y vigente: mostrar video y métricas, pedir OK explícito y recién entonces registrar.'
      };
    }
  } else if (!masterCoverage.complete) {
    nextAllowed = {
      operation: 'render',
      command: `node kit/render.js --project ${cliPath()} --profile master`,
      requires_human: false,
      reason: masterCoverage.message || 'Faltan frames master vigentes.'
    };
  } else if (!canonicalMasterEntry || !canonicalMasterVerified || !canonicalMasterVerified.verified || !visualHashMatchesDraft) {
    nextAllowed = {
      operation: 'encode',
      command: `node kit/encode.js --project ${cliPath()} --profile master --ext png`,
      requires_human: false,
      reason: 'El master canónico no coincide con el contenido/frames vigentes; re-encodear master.'
    };
  } else if (!deliveryVerified) {
    const qcFailed = canonicalQcEval.validation_status === 'failed' || (selectedQc && selectedQc.data && Array.isArray(selectedQc.data.blocking_failures) && selectedQc.data.blocking_failures.length > 0);
    if (qcFailed) {
      nextAllowed = {
        operation: 'qc',
        command: `node kit/qc.js --project ${cliPath()} --loudness`,
        requires_human: true,
        reason: `QC falló (${canonicalQcEval.validation_status || 'failed'}): resolver las fallas antes de continuar.`
      };
    } else {
      nextAllowed = {
        operation: 'qc',
        command: `node kit/qc.js --project ${cliPath()} --loudness`,
        requires_human: false,
        reason: canonicalQcEval.current
          ? `QC vigente insuficiente (${canonicalQcEval.validation_status || 'sin validation_status'}); ejecutar QC con --loudness.`
          : 'Ejecutar QC --loudness sobre el master canónico.'
      };
    }
  } else {
    nextAllowed = {
      operation: 'deliver',
      command: null,
      requires_human: true,
      reason: 'Master canónico verificado (encode, draft y QC); informar métricas y confirmar la entrega con el usuario.'
    };
  }

  // -------------------------------------------------------------------------
  // Etapa actual
  // -------------------------------------------------------------------------
  let stage;
  if (contactStatus !== STATUS.APPROVED) stage = 'contact';
  else if (draftStatus !== STATUS.APPROVED) stage = 'draft';
  else if (!deliveryVerified) stage = 'master';
  else stage = 'delivery';

  const report = {
    schema_version: 1,
    tool: 'status',
    generated_at: new Date().toISOString(),
    project: {
      name: config.name || path.basename(project.dir),
      type,
      stage,
      width: project.width,
      height: project.height,
      fps: project.fps,
      duration_sec: project.duration,
      total_frames: project.frames,
      outputs_video: canonicalRel,
      audio_mix: audioMixConfig || null
    },
    contact: contactReport,
    draft: draftReport,
    master: masterReport,
    encodes: {
      registry: relOf(registryPath),
      present: registryPresent,
      valid_structure: registryValidStructure,
      entries: verifiedEntries
    },
    qc: qcReport,
    audio: {
      mix: audioMixReport
    },
    runs: runsReport,
    delivery: deliveryReport,
    blockers,
    blocked: blockers,
    allowed,
    next_allowed: nextAllowed
  };

  const exitCode = 0;
  if (jsonOutput) {
    process.stdout.write(JSON.stringify(report, null, 2) + '\n');
  } else {
    process.stdout.write(formatHuman(report) + '\n');
  }
  process.exit(exitCode);
}

function formatHuman(report) {
  const lines = [];
  lines.push(`Estado — ${report.project.name}`);
  lines.push(`- Tipo: ${report.project.type} · Etapa: ${report.project.stage}`);
  lines.push(`- Contact: ${report.contact.status}${report.contact.selection_source ? ` [${report.contact.selection_source}]` : ''}${report.contact.approved_at ? ` · ${report.contact.approved_at}` : ''}${report.contact.message ? ` · ${report.contact.message}` : ''}`);
  lines.push(`- Draft: ${report.draft.status}${report.draft.approved_at ? ` · ${report.draft.approved_at}` : ''} · frames ${report.draft.frames.present}/${report.draft.frames.expected}${report.draft.message ? ` · ${report.draft.message}` : ''}`);
  lines.push(`- Master: ${report.master.status} · frames ${report.master.frames.present}/${report.master.frames.expected} · encode ${report.master.encode ? report.master.encode.status : 'missing'}`);
  lines.push(`- QC: ${report.qc.status}${report.qc.validation_status ? ` (${report.qc.validation_status})` : ''}${report.qc.path ? ` · ${report.qc.path}` : ''}${report.qc.message ? ` · ${report.qc.message}` : ''}`);
  lines.push(`- Audio: ${report.audio.mix.configured ? `${report.audio.mix.path} · ${report.audio.mix.status}` : 'sin mezcla configurada'}`);
  lines.push(`- Entrega: ${report.delivery.canonical} · ${report.delivery.verified ? 'VERIFICADA' : 'NO VERIFICADA'} · alternos: ${report.delivery.alternates.length}`);
  if (report.blockers.length) {
    lines.push('- Bloqueos:');
    for (const blocker of report.blockers.slice(0, 5)) lines.push(`  - [${blocker.stage}] ${blocker.code}: ${blocker.message}`);
    if (report.blockers.length > 5) lines.push(`  … y ${report.blockers.length - 5} más`);
  } else {
    lines.push('- Bloqueos: (ninguno)');
  }
  lines.push(`- Próximo paso permitido: ${report.next_allowed.operation}${report.next_allowed.requires_human ? ' (requiere intervención humana)' : ''}${report.next_allowed.command ? ` → ${report.next_allowed.command}` : ''} · ${report.next_allowed.reason}`);
  const runs = report.runs;
  lines.push(`- Últimas corridas: runs.jsonl ${runs.present ? `${runs.valid_lines} válidas / ${runs.corrupted_lines} corruptas` : 'ausente'}${runs.last_render ? ` · último render ${runs.last_render.status}` : ''}${runs.last_qc ? ` · último QC ${runs.last_qc.status}` : ''}`);
  return lines.join('\n');
}

main();
