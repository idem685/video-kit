/**
 * timeline.js — validación pura y conservadora de timeline.json.
 *
 * No escribe archivos ni ejecuta procesos. Valida solo las convenciones
 * documentadas en docs/GUIA.md §2.3 y tolera campos ausentes o desconocidos
 * para no romper proyectos legacy.
 *
 * Capas:
 *   - acts y shots son secuenciales: el solapamiento dentro de la misma capa
 *     (shots dentro del mismo acto) es error. Los gaps están permitidos.
 *   - subtitles y cues son capas paralelas: pueden convivir con acts/shots y
 *     entre sí. El solapamiento de subtítulos entre sí es una advertencia.
 *   - cues son instantes: varios cues en el mismo frame están permitidos.
 *
 * API:
 *   validateTimeline(project, timeline, elementsRegistry)
 *     project: objeto tipo loadProject() o { fps, frames|total_frames,
 *              duration|duration_sec, config }.
 *     timeline: objeto parseado de timeline.json, o null/undefined.
 *     elementsRegistry: registro normalizado de validateElements()
 *              (id -> { type, ... }) o config.elements crudo; opcional.
 *   Devuelve { ok, errors, warnings, info }.
 */

function isPlainObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function isPositiveInteger(value) {
  return Number.isInteger(value) && value > 0;
}

function isNonNegativeInteger(value) {
  return Number.isInteger(value) && value >= 0;
}

function isPositiveNumber(value) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

function push(list, code, path, message) {
  list.push({ code, path, message });
}

function projectFps(project) {
  const value = project && (project.fps !== undefined ? project.fps : (project.config && project.config.fps));
  return isPositiveNumber(value) ? Number(value) : null;
}

function projectFrames(project) {
  const direct = project && (project.frames !== undefined
    ? project.frames
    : (project.total_frames !== undefined ? project.total_frames : (project.config && project.config.total_frames)));
  if (isPositiveInteger(direct)) return direct;
  const fps = projectFps(project);
  const duration = projectDuration(project);
  if (fps && isPositiveNumber(duration)) return Math.max(1, Math.round(duration * fps));
  return null;
}

function projectDuration(project) {
  const direct = project && (project.duration !== undefined
    ? project.duration
    : (project.duration_sec !== undefined ? project.duration_sec : (project.config && project.config.duration_sec)));
  return isPositiveNumber(direct) ? Number(direct) : null;
}

function projectDurationTolerance(project) {
  const configured = project && project.config && project.config.qc && project.config.qc.duration_tolerance;
  return isPositiveNumber(configured) ? Number(configured) : 0.05;
}

function registryGet(registry, id) {
  if (!registry || typeof registry !== 'object') return undefined;
  return Object.prototype.hasOwnProperty.call(registry, id) ? registry[id] : undefined;
}

function validateRange(entry, path, maxFrames, errors) {
  if (!Number.isInteger(entry.start) || !Number.isInteger(entry.end)) {
    push(errors, 'timeline.range.not_integer', path, 'start y end deben ser frames enteros.');
    return null;
  }
  if (entry.start < 0 || entry.end <= entry.start) {
    push(errors, 'timeline.range.invalid', path, `rango inválido [${entry.start}, ${entry.end}): debe cumplir 0 <= start < end.`);
    return null;
  }
  if (maxFrames !== null && entry.end > maxFrames) {
    push(errors, 'timeline.range.out_of_bounds', path, `rango [${entry.start}, ${entry.end}) excede total_frames (${maxFrames}).`);
    return null;
  }
  return { start: entry.start, end: entry.end };
}

function validateEntryId(entry, path, seenIds, errors, warnings, kind) {
  if (entry.id === undefined) return null;
  if (typeof entry.id !== 'string' || !entry.id.trim()) {
    push(errors, `timeline.${kind}.id_invalid`, path, 'id debe ser un string no vacío.');
    return null;
  }
  if (seenIds.has(entry.id)) {
    push(errors, `timeline.${kind}.id_duplicate`, path, `id "${entry.id}" duplicado (ya usado en ${seenIds.get(entry.id)}).`);
  } else {
    seenIds.set(entry.id, path);
  }
  return entry.id;
}

function sortedByStart(items) {
  return [...items].sort((a, b) => (a.start - b.start) || (a.end - b.end) || (a.index - b.index));
}

function checkSequentialOverlaps(items, code, pathName, errors, label) {
  const sorted = sortedByStart(items);
  let prev = null;
  let maxEndItem = null;
  for (const item of sorted) {
    if (prev) {
      if (item.start < maxEndItem.end) {
        push(
          errors,
          code,
          `${pathName}[${item.index}]`,
          `${label} [${item.start}, ${item.end}) se solapa con ${label} [${maxEndItem.start}, ${maxEndItem.end}) (${pathName}[${maxEndItem.index}]).`
        );
      }
    }
    if (!maxEndItem || item.end > maxEndItem.end) maxEndItem = item;
    prev = item;
  }
}

function validateActs(project, timeline, maxFrames, effectiveFps, errors, warnings, info) {
  const acts = timeline.acts;
  if (acts === undefined) return { list: null, byId: new Map() };
  if (!Array.isArray(acts)) {
    push(errors, 'timeline.acts.invalid_type', 'acts', 'acts debe ser un array.');
    return { list: null, byId: new Map() };
  }
  const ids = new Map();
  const byId = new Map();
  const valid = [];
  acts.forEach((act, index) => {
    const path = `acts[${index}]`;
    if (!isPlainObject(act)) {
      push(errors, 'timeline.acts.invalid_entry', path, 'cada acto debe ser un objeto.');
      return;
    }
    const id = validateEntryId(act, path, ids, errors, warnings, 'acts');
    const range = validateRange(act, path, maxFrames, errors);
    if (range) {
      const item = { index, id, start: range.start, end: range.end };
      valid.push(item);
      if (id && !byId.has(id)) byId.set(id, item);
    }
  });
  checkSequentialOverlaps(valid, 'timeline.acts.overlap', 'acts', errors, 'el acto');
  if (valid.length && maxFrames !== null) {
    const sorted = sortedByStart(valid);
    const gaps = [];
    for (let i = 1; i < sorted.length; i++) {
      if (sorted[i].start > sorted[i - 1].end) {
        gaps.push(`[${sorted[i - 1].end}, ${sorted[i].start})`);
      }
    }
    if (sorted[0].start > 0) gaps.unshift(`[0, ${sorted[0].start})`);
    if (sorted[sorted.length - 1].end < maxFrames) gaps.push(`[${sorted[sorted.length - 1].end}, ${maxFrames})`);
    if (gaps.length) {
      push(info, 'timeline.acts.gaps', 'acts', `Los actos no cubren todo el timeline; gaps permitidos: ${gaps.join(', ')}.`);
    }
  }
  return { list: valid, byId };
}

function validateShots(timeline, maxFrames, actsInfo, errors, warnings) {
  const shots = timeline.shots;
  if (shots === undefined) return [];
  if (!Array.isArray(shots)) {
    push(errors, 'timeline.shots.invalid_type', 'shots', 'shots debe ser un array.');
    return [];
  }
  const ids = new Map();
  const valid = [];
  shots.forEach((shot, index) => {
    const path = `shots[${index}]`;
    if (!isPlainObject(shot)) {
      push(errors, 'timeline.shots.invalid_entry', path, 'cada shot debe ser un objeto.');
      return;
    }
    const id = validateEntryId(shot, path, ids, errors, warnings, 'shots');
    let actKey = '__none__';
    if (shot.act !== undefined) {
      if (typeof shot.act !== 'string' || !shot.act.trim()) {
        push(warnings, 'timeline.shots.act_invalid', path, 'shot.act debería ser un string no vacío; se ignora para agrupar.');
      } else {
        actKey = shot.act;
        if (actsInfo.list) {
          const act = actsInfo.byId.get(shot.act);
          if (!act) {
            push(warnings, 'timeline.shots.unknown_act', path, `act "${shot.act}" no existe en acts.`);
          } else {
            const range = validateRangeForContainment(shot, maxFrames, errors, path);
            if (range && (range.start < act.start || range.end > act.end)) {
              push(warnings, 'timeline.shots.outside_act', path, `shot [${range.start}, ${range.end}) queda fuera del act "${shot.act}" [${act.start}, ${act.end}).`);
            }
          }
        }
      }
    }
    const range = validRangeCached(shot, path, maxFrames, errors);
    if (range) valid.push({ index, id, actKey, start: range.start, end: range.end });
  });

  // Solapamiento dentro de la misma capa secuencial (mismo acto o shots sin acto).
  const groups = new Map();
  for (const shot of valid) {
    if (!groups.has(shot.actKey)) groups.set(shot.actKey, []);
    groups.get(shot.actKey).push(shot);
  }
  for (const [actKey, list] of groups) {
    const sorted = sortedByStart(list);
    let maxEndItem = null;
    for (const shot of sorted) {
      if (maxEndItem && shot.start < maxEndItem.end) {
        const where = actKey === '__none__' ? 'shots sin acto' : `shots del acto "${actKey}"`;
        push(
          errors,
          'timeline.shots.overlap',
          `shots[${shot.index}]`,
          `${where}: [${shot.start}, ${shot.end}) se solapa con shots[${maxEndItem.index}] [${maxEndItem.start}, ${maxEndItem.end}).`
        );
      }
      if (!maxEndItem || shot.end > maxEndItem.end) maxEndItem = shot;
    }
  }
  // Solapamientos entre actos distintos: advertencia, no error (capas de autoría).
  const allSorted = sortedByStart(valid);
  let maxEndAll = null;
  for (const shot of allSorted) {
    if (maxEndAll && shot.start < maxEndAll.end && shot.actKey !== maxEndAll.actKey) {
      push(
        warnings,
        'timeline.shots.overlap_cross_act',
        `shots[${shot.index}]`,
        `[${shot.start}, ${shot.end}) se solapa con shots[${maxEndAll.index}] [${maxEndAll.start}, ${maxEndAll.end}) de otro acto.`
      );
    }
    if (!maxEndAll || shot.end > maxEndAll.end) maxEndAll = shot;
  }
  return valid;
}

function validateRangeForContainment(entry, maxFrames, errors, path) {
  if (!Number.isInteger(entry.start) || !Number.isInteger(entry.end)) return null;
  if (entry.start < 0 || entry.end <= entry.start) return null;
  if (maxFrames !== null && entry.end > maxFrames) return null;
  return { start: entry.start, end: entry.end };
}

function validRangeCached(entry, path, maxFrames, errors) {
  return validateRange(entry, path, maxFrames, errors);
}

function validateSubtitles(timeline, maxFrames, elementsRegistry, errors, warnings) {
  const subtitles = timeline.subtitles;
  if (subtitles === undefined) return [];
  if (!Array.isArray(subtitles)) {
    push(errors, 'timeline.subtitles.invalid_type', 'subtitles', 'subtitles debe ser un array.');
    return [];
  }
  const valid = [];
  subtitles.forEach((cue, index) => {
    const path = `subtitles[${index}]`;
    if (!isPlainObject(cue)) {
      push(errors, 'timeline.subtitles.invalid_entry', path, 'cada subtítulo debe ser un objeto.');
      return;
    }
    const range = validateRange(cue, path, maxFrames, errors);
    if (range) valid.push({ index, start: range.start, end: range.end });
    if (cue.lines === undefined) {
      push(warnings, 'timeline.subtitles.missing_lines', path, 'el subtítulo no declara lines.');
    } else if (!Array.isArray(cue.lines)) {
      push(errors, 'timeline.subtitles.lines_invalid', path, 'lines debe ser un array de strings o referencias { "el": "id" }.');
    } else {
      cue.lines.forEach((line, lineIndex) => {
        const linePath = `${path}.lines[${lineIndex}]`;
        if (typeof line === 'string') return;
        if (!isPlainObject(line) || typeof line.el !== 'string' || !line.el.trim() || Object.keys(line).length !== 1) {
          push(errors, 'timeline.subtitles.line_invalid', linePath, 'cada línea debe ser un string literal o { "el": "<id>" } (única clave).');
          return;
        }
        if (elementsRegistry !== undefined && elementsRegistry !== null) {
          const def = registryGet(elementsRegistry, line.el);
          if (!def) {
            push(errors, 'timeline.subtitles.ref_missing', linePath, `referencia a "${line.el}" inexistente en elements.`);
          } else if (def.type !== 'text') {
            push(errors, 'timeline.subtitles.ref_type', linePath, `referencia a "${line.el}" debe ser de tipo text (es ${String(def.type)}).`);
          }
        }
      });
    }
  });
  // Los subtítulos suelen ser una capa secuencial; solaparse puede ocultar texto,
  // pero una escena custom podría superponerlos: advertencia, no error.
  const sorted = sortedByStart(valid);
  let maxEndItem = null;
  for (const cue of sorted) {
    if (maxEndItem && cue.start < maxEndItem.end) {
      push(
        warnings,
        'timeline.subtitles.overlap',
        `subtitles[${cue.index}]`,
        `[${cue.start}, ${cue.end}) se solapa con subtitles[${maxEndItem.index}] [${maxEndItem.start}, ${maxEndItem.end}).`
      );
    }
    if (!maxEndItem || cue.end > maxEndItem.end) maxEndItem = cue;
  }
  return valid;
}

function validateCues(timeline, maxFrames, effectiveFps, errors, warnings) {
  const cues = timeline.cues;
  if (cues === undefined) return [];
  if (!Array.isArray(cues)) {
    push(errors, 'timeline.cues.invalid_type', 'cues', 'cues debe ser un array.');
    return [];
  }
  const ids = new Map();
  const valid = [];
  cues.forEach((cue, index) => {
    const path = `cues[${index}]`;
    if (!isPlainObject(cue)) {
      push(errors, 'timeline.cues.invalid_entry', path, 'cada cue debe ser un objeto.');
      return;
    }
    if (cue.id === undefined) {
      push(warnings, 'timeline.cues.id_missing', path, 'cue sin id (recomendado para trazabilidad).');
    } else {
      validateEntryId(cue, path, ids, errors, warnings, 'cues');
    }
    let frameOk = false;
    if (!Number.isInteger(cue.frame) || cue.frame < 0) {
      push(errors, 'timeline.cues.frame_invalid', path, 'cue.frame debe ser un entero >= 0.');
    } else if (maxFrames !== null && cue.frame >= maxFrames) {
      push(errors, 'timeline.cues.out_of_bounds', path, `cue.frame ${cue.frame} fuera de rango (total_frames=${maxFrames}).`);
    } else {
      frameOk = true;
    }
    if (cue.sec !== undefined) {
      if (typeof cue.sec !== 'number' || !Number.isFinite(cue.sec) || cue.sec < 0) {
        push(errors, 'timeline.cues.sec_invalid', path, 'cue.sec debe ser un número finito >= 0.');
      } else if (frameOk && effectiveFps) {
        const expectedSec = cue.frame / effectiveFps;
        const tolerance = Math.max(0.001, 0.5 / effectiveFps);
        if (Math.abs(cue.sec - expectedSec) > tolerance) {
          push(
            warnings,
            'timeline.cues.sec_mismatch',
            path,
            `cue.sec ${cue.sec} no coincide con frame ${cue.frame}/${effectiveFps} = ${Number(expectedSec.toFixed(4))} (tolerancia ±${Number(tolerance.toFixed(4))} s).`
          );
        }
      }
    }
    if (frameOk) valid.push({ index, id: cue.id || null, frame: cue.frame });
  });
  return valid;
}

function validateAudioRef(timeline, field, projectDurationSec, durationTolerance, errors, warnings) {
  const raw = timeline[field];
  if (raw === undefined) return;
  if (!isPlainObject(raw)) {
    push(errors, `timeline.${field}.invalid_type`, field, `${field} debe ser un objeto.`);
    return;
  }
  if (raw.file !== undefined && (typeof raw.file !== 'string' || !raw.file.trim())) {
    push(errors, `timeline.${field}.file_invalid`, `${field}.file`, `${field}.file debe ser un string no vacío.`);
  }
  if (raw.duration_sec !== undefined) {
    if (typeof raw.duration_sec !== 'number' || !Number.isFinite(raw.duration_sec) || raw.duration_sec < 0) {
      push(errors, `timeline.${field}.duration_invalid`, `${field}.duration_sec`, `${field}.duration_sec debe ser un número finito >= 0.`);
    } else if (field === 'mix' && projectDurationSec && Math.abs(raw.duration_sec - projectDurationSec) > durationTolerance) {
      push(
        warnings,
        'timeline.mix.duration_mismatch',
        `${field}.duration_sec`,
        `mix.duration_sec ${raw.duration_sec} difiere de la duración del proyecto ${projectDurationSec} (tolerancia ±${durationTolerance} s).`
      );
    }
  }
  if (raw.sample_rate !== undefined && !(Number.isInteger(raw.sample_rate) && raw.sample_rate > 0)) {
    push(warnings, `timeline.${field}.sample_rate_invalid`, `${field}.sample_rate`, `${field}.sample_rate debe ser un entero positivo.`);
  }
  if (raw.channels !== undefined && !(Number.isInteger(raw.channels) && raw.channels > 0)) {
    push(warnings, `timeline.${field}.channels_invalid`, `${field}.channels`, `${field}.channels debe ser un entero positivo.`);
  }
}

function validateTimeline(project, timeline, elementsRegistry) {
  const errors = [];
  const warnings = [];
  const info = [];
  if (timeline === undefined || timeline === null) {
    push(info, 'timeline.absent', 'timeline', 'Sin timeline.json (opcional).');
    return { ok: true, errors, warnings, info };
  }
  if (!isPlainObject(timeline)) {
    push(errors, 'timeline.invalid_type', 'timeline', 'timeline debe ser un objeto JSON.');
    return { ok: false, errors, warnings, info };
  }

  const expectedFps = projectFps(project);
  const expectedFrames = projectFrames(project);
  const expectedDuration = projectDuration(project);
  const durationTolerance = projectDurationTolerance(project);

  let declaredFps = null;
  if (timeline.fps !== undefined) {
    if (!isPositiveNumber(timeline.fps)) {
      push(errors, 'timeline.fps.invalid', 'fps', 'timeline.fps debe ser un número positivo.');
    } else {
      declaredFps = Number(timeline.fps);
      if (expectedFps && Math.abs(declaredFps - expectedFps) > 1e-6) {
        push(errors, 'timeline.fps.mismatch', 'fps', `timeline.fps ${declaredFps} no coincide con project.fps ${expectedFps}.`);
      }
    }
  }
  const effectiveFps = expectedFps || declaredFps || null;

  let declaredFrames = null;
  if (timeline.total_frames !== undefined) {
    if (!isPositiveInteger(timeline.total_frames)) {
      push(errors, 'timeline.total_frames.invalid', 'total_frames', 'timeline.total_frames debe ser un entero positivo.');
    } else {
      declaredFrames = timeline.total_frames;
      if (expectedFrames && declaredFrames !== expectedFrames) {
        push(errors, 'timeline.total_frames.mismatch', 'total_frames', `timeline.total_frames ${declaredFrames} no coincide con project.total_frames ${expectedFrames}.`);
      }
    }
  }
  const maxFrames = expectedFrames || declaredFrames || null;
  if (maxFrames === null) {
    push(warnings, 'timeline.frames_unknown', 'total_frames', 'No se pudo determinar total_frames para validar rangos.');
  }

  let declaredDuration = null;
  if (timeline.duration_sec !== undefined) {
    if (!isPositiveNumber(timeline.duration_sec)) {
      push(errors, 'timeline.duration.invalid', 'duration_sec', 'timeline.duration_sec debe ser un número positivo.');
    } else {
      declaredDuration = Number(timeline.duration_sec);
      if (expectedDuration && Math.abs(declaredDuration - expectedDuration) > durationTolerance) {
        push(
          warnings,
          'timeline.duration.mismatch',
          'duration_sec',
          `timeline.duration_sec ${declaredDuration} difiere de project.duration ${expectedDuration} (tolerancia ±${durationTolerance} s).`
        );
      }
      if (declaredFrames && effectiveFps) {
        const framesDuration = declaredFrames / effectiveFps;
        if (Math.abs(declaredDuration - framesDuration) > Math.max(0.05, 1 / effectiveFps)) {
          push(
            warnings,
            'timeline.duration.frames_mismatch',
            'duration_sec',
            `timeline.duration_sec ${declaredDuration} no coincide con total_frames/fps (${Number(framesDuration.toFixed(4))} s).`
          );
        }
      }
    }
  }

  const actsInfo = validateActs(project, timeline, maxFrames, effectiveFps, errors, warnings, info);
  const shots = validateShots(timeline, maxFrames, actsInfo, errors, warnings);
  const subtitles = validateSubtitles(timeline, maxFrames, elementsRegistry, errors, warnings);
  const cues = validateCues(timeline, maxFrames, effectiveFps, errors, warnings);
  validateAudioRef(timeline, 'source_audio', expectedDuration, durationTolerance, errors, warnings);
  validateAudioRef(timeline, 'mix', expectedDuration, durationTolerance, errors, warnings);

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    info,
    summary: {
      acts: actsInfo.list ? actsInfo.list.length : 0,
      shots: shots.length,
      subtitles: subtitles.length,
      cues: cues.length
    }
  };
}

module.exports = {
  validateTimeline
};
