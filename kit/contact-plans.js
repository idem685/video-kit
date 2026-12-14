/**
 * contact-plans.js — selección pura y determinista de planos para contact sheet.
 *
 * No accede a disco, no usa Chromium y no importa approval.js/contact.js.
 * La selección automática propone puntos técnicos estables de revisión; no
 * reemplaza el criterio editorial humano. `--frames` y `approval_frames`
 * (array) tienen precedencia absoluta y el humano sigue aprobando la hoja.
 *
 * Precedencia:
 *   1. framesArg (--frames)                 -> source: "cli"
 *   2. approval_frames array no vacío       -> source: "config"
 *   3. ausente / [] / "auto":
 *        con timelines shots|acts|subtitles -> source: "auto"
 *        sin estructura temporal            -> source: "default" (3 legacy)
 */
const SELECTOR_VERSION = 'auto-1';
const DEFAULT_SELECTOR_VERSION = 'default-1';
const DEFAULT_MAX_AUTO_PLANS = 12;
const MAX_AUTO_PLANS_LIMIT = 24;
const MIN_GAP_SECONDS = 0.35;

function isPlainObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function isPositiveInteger(value) {
  return Number.isInteger(value) && value > 0;
}

function isNonNegativeInteger(value) {
  return Number.isInteger(value) && value >= 0;
}

function padIndex(index) {
  return String(index + 1).padStart(2, '0');
}

function validFrame(frame, totalFrames) {
  return Number.isInteger(frame) && frame >= 0 && frame < totalFrames;
}

function resolveMaxAutoPlans(project, cliValue) {
  let raw;
  let origin;
  if (cliValue !== undefined && cliValue !== null) {
    raw = cliValue;
    origin = '--max-plans';
  } else if (project && project.config && isPlainObject(project.config.contact)
    && project.config.contact.max_plans !== undefined && project.config.contact.max_plans !== null) {
    raw = project.config.contact.max_plans;
    origin = 'project.json → contact.max_plans';
  } else {
    raw = DEFAULT_MAX_AUTO_PLANS;
    origin = 'default';
  }
  const value = typeof raw === 'number' ? raw : Number(String(raw).trim());
  if (!Number.isInteger(value) || value < 1 || value > MAX_AUTO_PLANS_LIMIT) {
    throw new Error(`Valor inválido para ${origin}: ${raw}. Debe ser un entero entre 1 y ${MAX_AUTO_PLANS_LIMIT}.`);
  }
  return value;
}

function parseCliFrames(raw, totalFrames) {
  const list = String(raw).split(',').map((token, index) => ({
    name: padIndex(index),
    frame: parseInt(token, 10)
  }));
  return list.filter(item => validFrame(item.frame, totalFrames));
}

function parseConfigFrames(configured, totalFrames) {
  const list = configured.map((item, index) => {
    const numeric = typeof item === 'number';
    const obj = isPlainObject(item) ? item : null;
    const frame = numeric ? item : Number(obj ? obj.frame : NaN);
    const name = numeric
      ? padIndex(index)
      : (obj && obj.name ? String(obj.name) : padIndex(index));
    return { name, frame };
  });
  return list.filter(item => Number.isFinite(item.frame) && validFrame(item.frame, totalFrames));
}

function defaultFrames(totalFrames) {
  const list = [
    { name: 'inicio', frame: 0 },
    { name: 'medio', frame: Math.floor(totalFrames / 2) },
    { name: 'cierre', frame: totalFrames - 1 }
  ];
  return list.filter(item => validFrame(item.frame, totalFrames));
}

function resolveLineText(line, elementsMap) {
  if (typeof line === 'string') return line;
  if (isPlainObject(line) && typeof line.el === 'string') {
    const def = elementsMap && Object.prototype.hasOwnProperty.call(elementsMap, line.el) ? elementsMap[line.el] : null;
    if (def && def.type === 'text' && typeof def.value === 'string') return def.value;
    return `<el:${line.el}>`;
  }
  return '';
}

function subtitleTextKey(cue, elementsMap) {
  if (!cue || !Array.isArray(cue.lines)) return '';
  return cue.lines.map(line => resolveLineText(line, elementsMap)).join('\n');
}

function subtitleLabel(cue, elementsMap) {
  if (!cue || !Array.isArray(cue.lines)) return '';
  const text = cue.lines.map(line => resolveLineText(line, elementsMap)).filter(Boolean).join(' ');
  return text.length > 60 ? `${text.slice(0, 57)}...` : text;
}

function collectSubtitles(timeline, totalFrames, elementsMap) {
  const raw = timeline && Array.isArray(timeline.subtitles) ? timeline.subtitles : [];
  const out = [];
  let previousKey = null;
  raw.forEach((cue, index) => {
    if (!isPlainObject(cue)) return;
    if (!isNonNegativeInteger(cue.start) || !isNonNegativeInteger(cue.end)) return;
    if (cue.start >= cue.end || cue.end > totalFrames) return;
    const key = subtitleTextKey(cue, elementsMap);
    if (previousKey !== null && key === previousKey) return; // sin duplicados consecutivos
    previousKey = key;
    out.push({
      index,
      start: cue.start,
      end: cue.end,
      key,
      label: subtitleLabel(cue, elementsMap)
    });
  });
  return out;
}

function collectSegments(timeline, totalFrames, elementsMap) {
  if (!isPlainObject(timeline)) return { segments: [], subtitles: [] };
  const subtitles = collectSubtitles(timeline, totalFrames, elementsMap);
  const mapRanges = (items, kind) => {
    if (!Array.isArray(items)) return [];
    const segments = [];
    items.forEach((item, index) => {
      if (!isPlainObject(item)) return;
      if (!isNonNegativeInteger(item.start) || !isNonNegativeInteger(item.end)) return;
      if (item.start >= item.end || item.end > totalFrames) return;
      const id = typeof item.id === 'string' && item.id.trim() ? item.id.trim() : null;
      const label = typeof item.label === 'string' && item.label.trim()
        ? item.label.trim()
        : (id || `${kind} ${index + 1}`);
      segments.push({
        kind,
        index,
        id,
        label,
        act: typeof item.act === 'string' && item.act.trim() ? item.act.trim() : null,
        start: item.start,
        end: item.end
      });
    });
    return segments;
  };
  const shots = mapRanges(timeline.shots, 'shot');
  if (shots.length) return { segments: shots, subtitles };
  const acts = mapRanges(timeline.acts, 'act');
  if (acts.length) return { segments: acts, subtitles };
  if (subtitles.length) {
    const subtitleSegments = subtitles.map(item => ({
      kind: 'subtitle',
      index: item.index,
      id: null,
      label: item.label || `subtítulo ${item.index + 1}`,
      act: null,
      start: item.start,
      end: item.end
    }));
    return { segments: subtitleSegments, subtitles };
  }
  return { segments: [], subtitles };
}

function uniqueName(base, used) {
  let name = base;
  let suffix = 2;
  while (used.has(name)) {
    name = `${base}_${suffix}`;
    suffix++;
  }
  used.add(name);
  return name;
}

function segmentIdentity(segment, used) {
  let baseName;
  if (segment.kind === 'shot') baseName = segment.id ? segment.id : `shot_${segment.index + 1}`;
  else if (segment.kind === 'act') baseName = segment.id ? segment.id : `act_${segment.index + 1}`;
  else baseName = `sub_${segment.index + 1}`;
  const name = uniqueName(baseName, used);
  const item = {
    name,
    reason: 'segment_midpoint',
    label: segment.label
  };
  if (segment.kind === 'shot') {
    if (segment.id) item.shot_id = segment.id;
    if (segment.act) item.act_id = segment.act;
  } else if (segment.kind === 'act') {
    if (segment.id) item.act_id = segment.id;
  }
  return item;
}

function stratifiedSample(items, cap) {
  if (cap >= items.length) return [...items];
  if (cap === 1) return [items[Math.floor((items.length - 1) / 2)]];
  const selected = [];
  const used = new Set();
  for (let i = 0; i < cap; i++) {
    const index = Math.round((i * (items.length - 1)) / (cap - 1));
    const safeIndex = Math.min(items.length - 1, Math.max(0, index));
    if (!used.has(safeIndex)) {
      used.add(safeIndex);
      selected.push(items[safeIndex]);
    }
  }
  // Garantía determinista ante redondeos repetidos.
  for (let i = 0; selected.length < cap && i < items.length; i++) {
    if (!used.has(i)) {
      used.add(i);
      selected.push(items[i]);
    }
  }
  return selected;
}

function buildAutoSelection(project, effectiveCap) {
  const totalFrames = isPositiveInteger(project.frames) ? project.frames : 0;
  const fpsRaw = Number(project.fps !== undefined ? project.fps : (project.config && project.config.fps));
  const fps = Number.isFinite(fpsRaw) && fpsRaw > 0 ? fpsRaw : 30;
  const timeline = isPlainObject(project.timeline) ? project.timeline : null;
  if (!timeline || totalFrames <= 0) return null;
  const elementsMap = isPlainObject(project.config && project.config.elements) ? project.config.elements : {};
  const { segments, subtitles } = collectSegments(timeline, totalFrames, elementsMap);
  if (!segments.length) return null;

  const minGap = Math.max(1, Math.round(fps * MIN_GAP_SECONDS));
  const usedNames = new Set();
  const warnings = [];
  const accepted = [];
  const tooClose = frame => accepted.some(item => Math.abs(item.frame - frame) < minGap);

  // 1) Candidatos base de segmentos, con prioridad absoluta.
  const baseCandidates = [];
  for (const segment of segments) {
    const frame = segment.start + Math.floor((segment.end - segment.start) / 2);
    if (!validFrame(frame, totalFrames)) continue;
    if (tooClose(frame)) continue;
    const identity = segmentIdentity(segment, usedNames);
    const candidate = {
      ...identity,
      frame,
      _segmentStart: segment.start,
      _segmentEnd: segment.end,
      _segmentKind: segment.kind,
      _act: segment.act
    };
    accepted.push(candidate);
    baseCandidates.push(candidate);
  }
  if (!baseCandidates.length) return null;

  // 2) Eventos internos (cambios de subtítulo y cues) por segmento.
  const eventCandidates = [];
  const cues = Array.isArray(timeline.cues) ? timeline.cues : [];
  for (const segment of segments) {
    const events = new Map();
    const addEvent = (frame, reason) => {
      if (!Number.isInteger(frame) || frame <= segment.start || frame >= segment.end) return;
      if (!events.has(frame)) events.set(frame, new Set());
      events.get(frame).add(reason);
    };
    for (const subtitle of subtitles) {
      addEvent(subtitle.start, 'subtitle_change');
    }
    for (const cue of cues) {
      if (!isPlainObject(cue)) continue;
      addEvent(cue.frame, 'cue');
    }
    const frames = [...events.keys()].filter(frame => frame > segment.start && frame < segment.end).sort((a, b) => a - b);
    for (let i = 0; i < frames.length; i++) {
      const eventFrame = frames[i];
      const nextBoundary = i + 1 < frames.length ? frames[i + 1] : segment.end;
      const span = nextBoundary - eventFrame;
      if (span < 2) continue; // no hay punto interior posterior válido
      const point = eventFrame + Math.floor(span / 2);
      if (point <= eventFrame || point >= segment.end || point >= totalFrames) continue;
      const reasons = [...events.get(eventFrame)].sort();
      const reason = reasons.join('+');
      const identity = segmentIdentity(segment, usedNames);
      const candidate = {
        ...identity,
        name: uniqueName(`${identity.name}_${reason.replace(/[^a-z0-9]+/gi, '_')}`, usedNames),
        reason,
        frame: point,
        _segmentStart: segment.start,
        _segmentEnd: segment.end,
        _segmentKind: segment.kind,
        _act: segment.act
      };
      eventCandidates.push(candidate);
    }
  }

  // 3) Aplicar cap con prioridad base > eventos y muestreo estratificado.
  let selected;
  let omitted = 0;
  if (baseCandidates.length > effectiveCap) {
    if (effectiveCap === 1) {
      selected = [stratifiedSample(baseCandidates, 1)[0]];
    } else {
      selected = stratifiedSample(baseCandidates, effectiveCap);
    }
    omitted = baseCandidates.length - selected.length;
  } else {
    const selectedBases = [...baseCandidates];
    const remaining = Math.max(0, effectiveCap - selectedBases.length);
    const acceptedEvents = [];
    for (const candidate of eventCandidates) {
      if (selectedBases.some(item => Math.abs(item.frame - candidate.frame) < minGap)) continue;
      if (acceptedEvents.some(item => Math.abs(item.frame - candidate.frame) < minGap)) continue;
      acceptedEvents.push(candidate);
    }
    let selectedEvents = [];
    if (remaining > 0) {
      selectedEvents = stratifiedSample(acceptedEvents, remaining);
    }
    omitted = acceptedEvents.length - selectedEvents.length;
    selected = [...selectedBases, ...selectedEvents];
  }
  if (omitted > 0) {
    warnings.push(`Se omitieron ${omitted} candidato(s) por superar el tope de ${effectiveCap} plano(s); usá --frames para elegir manualmente.`);
  }

  const frames = selected
    .sort((a, b) => a.frame - b.frame || String(a.name).localeCompare(String(b.name)))
    .map(item => {
      const out = { name: item.name, frame: item.frame, reason: item.reason };
      if (item.label) out.label = item.label;
      if (item.shot_id) out.shot_id = item.shot_id;
      if (item.act_id) out.act_id = item.act_id;
      return out;
    });

  return {
    frames,
    source: 'auto',
    selector_version: SELECTOR_VERSION,
    max_auto_plans: effectiveCap,
    warnings
  };
}

function resolveContactSelection(project, options = {}) {
  const framesArg = options.framesArg !== undefined ? options.framesArg : null;
  const effectiveCap = resolveMaxAutoPlans(project, options.maxAutoPlans);
  const totalFrames = isPositiveInteger(project && project.frames) ? project.frames : 0;

  if (framesArg !== null && framesArg !== undefined && String(framesArg).trim() !== '') {
    return {
      frames: parseCliFrames(framesArg, totalFrames),
      source: 'cli',
      selector_version: null,
      max_auto_plans: null,
      warnings: []
    };
  }

  const configured = project && project.config ? project.config.approval_frames : undefined;
  if (Array.isArray(configured) && configured.length > 0) {
    return {
      frames: parseConfigFrames(configured, totalFrames),
      source: 'config',
      selector_version: null,
      max_auto_plans: null,
      warnings: []
    };
  }

  const auto = buildAutoSelection(project, effectiveCap);
  if (auto) return auto;

  return {
    frames: defaultFrames(totalFrames),
    source: 'default',
    selector_version: DEFAULT_SELECTOR_VERSION,
    max_auto_plans: null,
    warnings: []
  };
}

module.exports = {
  SELECTOR_VERSION,
  DEFAULT_SELECTOR_VERSION,
  DEFAULT_MAX_AUTO_PLANS,
  MAX_AUTO_PLANS_LIMIT,
  resolveMaxAutoPlans,
  resolveContactSelection
};
