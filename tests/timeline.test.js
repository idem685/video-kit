/**
 * timeline.js — validación pura de timeline.json.
 * No escribe archivos ni usa proyectos reales.
 */
const { test } = require('node:test');
const assert = require('node:assert');
const { validateTimeline } = require('../kit/timeline.js');

const PROJECT = { fps: 30, frames: 300, duration: 10 };

function codes(list) {
  return list.map(item => item.code);
}

test('timeline ausente es válido con info; tipo inválido es error', () => {
  const absent = validateTimeline(PROJECT, null);
  assert.strictEqual(absent.ok, true);
  assert.deepStrictEqual(codes(absent.errors), []);
  assert.ok(codes(absent.info).includes('timeline.absent'));

  const invalid = validateTimeline(PROJECT, []);
  assert.strictEqual(invalid.ok, false);
  assert.ok(codes(invalid.errors).includes('timeline.invalid_type'));
});

test('timeline válido con capas paralelas: subtítulos y cues conviven con acts/shots', () => {
  const timeline = {
    version: 'v1',
    fps: 30,
    duration_sec: 10,
    total_frames: 300,
    source_audio: { file: 'audio/sources/narracion.mp3', duration_sec: 8.5, sample_rate: 44100, channels: 1 },
    mix: { file: 'audio/mixes/mezcla.wav', duration_sec: 10, sample_rate: 48000, channels: 2 },
    acts: [
      { id: 'act1', label: 'A', start: 0, end: 150 },
      { id: 'act2', label: 'B', start: 150, end: 300 }
    ],
    shots: [
      { id: 's01', act: 'act1', start: 0, end: 60 },
      { id: 's02', act: 'act1', start: 60, end: 120 },
      { id: 's03', act: 'act2', start: 150, end: 220 },
      { id: 's04', act: 'act2', start: 220, end: 299 }
    ],
    // subtítulos que cruzan cortes de shot (paralelos) y ref a elements
    subtitles: [
      { start: 10, end: 80, lines: ['Texto literal', { el: 'subject_name' }] },
      { start: 90, end: 140, lines: ['Otro texto'] },
      { start: 150, end: 250, lines: [{ el: 'subject_name' }] }
    ],
    cues: [
      { id: 'c1', frame: 30, sec: 1 },
      { id: 'c2', frame: 30, sec: 1 },
      { id: 'c3', frame: 150, sec: 5 }
    ],
    extra_desconocido: { seIgnora: true }
  };
  const registry = { subject_name: { type: 'text', value: 'Nombre' } };
  const result = validateTimeline(PROJECT, timeline, registry);
  assert.strictEqual(result.ok, true, JSON.stringify(result.errors));
  assert.deepStrictEqual(result.errors, []);
  assert.deepStrictEqual(result.warnings, []);
  assert.strictEqual(result.summary.acts, 2);
  assert.strictEqual(result.summary.shots, 4);
  assert.strictEqual(result.summary.subtitles, 3);
  assert.strictEqual(result.summary.cues, 3);
});

test('acts: solapamiento es error; ids duplicados error; tipo inválido error', () => {
  const overlap = validateTimeline(PROJECT, {
    acts: [
      { id: 'a1', start: 0, end: 160 },
      { id: 'a2', start: 150, end: 300 }
    ]
  });
  assert.strictEqual(overlap.ok, false);
  assert.ok(codes(overlap.errors).includes('timeline.acts.overlap'));

  const duplicate = validateTimeline(PROJECT, {
    acts: [
      { id: 'same', start: 0, end: 100 },
      { id: 'same', start: 100, end: 200 }
    ]
  });
  assert.strictEqual(duplicate.ok, false);
  assert.ok(codes(duplicate.errors).includes('timeline.acts.id_duplicate'));

  const badType = validateTimeline(PROJECT, { acts: {} });
  assert.ok(codes(badType.errors).includes('timeline.acts.invalid_type'));

  const badRange = validateTimeline(PROJECT, { acts: [{ id: 'a1', start: 10, end: 10 }] });
  assert.ok(codes(badRange.errors).includes('timeline.range.invalid'));
});

test('shots: solapamiento dentro del mismo acto es error; referencias suaves son warnings', () => {
  const sameAct = validateTimeline(PROJECT, {
    acts: [{ id: 'act1', start: 0, end: 300 }],
    shots: [
      { id: 's1', act: 'act1', start: 0, end: 80 },
      { id: 's2', act: 'act1', start: 70, end: 120 }
    ]
  });
  assert.strictEqual(sameAct.ok, false);
  assert.ok(codes(sameAct.errors).includes('timeline.shots.overlap'));

  const sequential = validateTimeline(PROJECT, {
    acts: [{ id: 'act1', start: 0, end: 300 }],
    shots: [
      { id: 's1', act: 'act1', start: 0, end: 80 },
      { id: 's2', act: 'act1', start: 80, end: 120 }
    ]
  });
  assert.strictEqual(sequential.ok, true);

  const warningsOnly = validateTimeline(PROJECT, {
    acts: [{ id: 'act1', start: 0, end: 100 }],
    shots: [
      { id: 's1', act: 'no_existe', start: 0, end: 40 },
      { id: 's2', act: 'act1', start: 90, end: 150 }
    ]
  });
  assert.strictEqual(warningsOnly.ok, true, JSON.stringify(warningsOnly.errors));
  assert.ok(codes(warningsOnly.warnings).includes('timeline.shots.unknown_act'));
  assert.ok(codes(warningsOnly.warnings).includes('timeline.shots.outside_act'));
});

test('shots en actos distintos solapados: warning, no error', () => {
  const result = validateTimeline(PROJECT, {
    acts: [
      { id: 'act1', start: 0, end: 100 },
      { id: 'act2', start: 100, end: 200 }
    ],
    shots: [
      { id: 's1', act: 'act1', start: 0, end: 100 },
      { id: 's2', act: 'act2', start: 90, end: 150 }
    ]
  });
  assert.strictEqual(result.ok, true, JSON.stringify(result.errors));
  assert.ok(codes(result.warnings).includes('timeline.shots.overlap_cross_act'));
  assert.ok(codes(result.warnings).includes('timeline.shots.outside_act'));
});

test('subtitles: solapamiento es warning; refs inválidas y tipos inválidos son errores', () => {
  const overlap = validateTimeline(PROJECT, {
    subtitles: [
      { start: 0, end: 60, lines: ['uno'] },
      { start: 50, end: 90, lines: ['dos'] }
    ]
  });
  assert.strictEqual(overlap.ok, true);
  assert.ok(codes(overlap.warnings).includes('timeline.subtitles.overlap'));

  const missingLines = validateTimeline(PROJECT, {
    subtitles: [{ start: 0, end: 20 }]
  });
  assert.strictEqual(missingLines.ok, true);
  assert.ok(codes(missingLines.warnings).includes('timeline.subtitles.missing_lines'));

  const registry = {
    subject_name: { type: 'text', value: 'Nombre' },
    case_photo: { type: 'image', src: 'assets/foto.png' }
  };
  const badRefs = validateTimeline(PROJECT, {
    subtitles: [{
      start: 0,
      end: 30,
      lines: [
        { el: 'no_existe' },
        { el: 'case_photo' },
        { el: 'subject_name', extra: true },
        { el: 'subject_name' }
      ]
    }]
  }, registry);
  assert.strictEqual(badRefs.ok, false);
  assert.ok(codes(badRefs.errors).includes('timeline.subtitles.ref_missing'));
  assert.ok(codes(badRefs.errors).includes('timeline.subtitles.ref_type'));
  assert.ok(codes(badRefs.errors).includes('timeline.subtitles.line_invalid'));

  const badLines = validateTimeline(PROJECT, {
    subtitles: [{ start: 0, end: 30, lines: 'no-es-array' }]
  });
  assert.strictEqual(badLines.ok, false);
  assert.ok(codes(badLines.errors).includes('timeline.subtitles.lines_invalid'));
});

test('cues: instantes; mismo frame permitido, id duplicado/frame fuera de rango error, sec mismatch warning', () => {
  const valid = validateTimeline(PROJECT, {
    cues: [
      { id: 'a', frame: 0, sec: 0 },
      { id: 'b', frame: 0, sec: 0 },
      { id: 'c', frame: 299, sec: 299 / 30 }
    ]
  });
  assert.strictEqual(valid.ok, true, JSON.stringify(valid.errors));

  const dup = validateTimeline(PROJECT, {
    cues: [
      { id: 'a', frame: 10, sec: 10 / 30 },
      { id: 'a', frame: 20, sec: 20 / 30 }
    ]
  });
  assert.strictEqual(dup.ok, false);
  assert.ok(codes(dup.errors).includes('timeline.cues.id_duplicate'));

  const out = validateTimeline(PROJECT, { cues: [{ id: 'x', frame: 300, sec: 10 }] });
  assert.strictEqual(out.ok, false);
  assert.ok(codes(out.errors).includes('timeline.cues.out_of_bounds'));

  const mismatch = validateTimeline(PROJECT, { cues: [{ id: 'x', frame: 90, sec: 9 }] });
  assert.strictEqual(mismatch.ok, true);
  assert.ok(codes(mismatch.warnings).includes('timeline.cues.sec_mismatch'));

  const noId = validateTimeline(PROJECT, { cues: [{ frame: 0 }] });
  assert.strictEqual(noId.ok, true);
  assert.ok(codes(noId.warnings).includes('timeline.cues.id_missing'));
});

test('coherencia con project: fps/total_frames distintos son error, duración distinta warning', () => {
  const fpsMismatch = validateTimeline(PROJECT, { fps: 25 });
  assert.strictEqual(fpsMismatch.ok, false);
  assert.ok(codes(fpsMismatch.errors).includes('timeline.fps.mismatch'));

  const framesMismatch = validateTimeline(PROJECT, { total_frames: 299 });
  assert.strictEqual(framesMismatch.ok, false);
  assert.ok(codes(framesMismatch.errors).includes('timeline.total_frames.mismatch'));

  const durationMismatch = validateTimeline(PROJECT, { duration_sec: 12 });
  assert.strictEqual(durationMismatch.ok, true);
  assert.ok(codes(durationMismatch.warnings).includes('timeline.duration.mismatch'));

  const audioMismatch = validateTimeline(PROJECT, {
    mix: { file: 'audio/mixes/x.wav', duration_sec: 8 }
  });
  assert.strictEqual(audioMismatch.ok, true);
  assert.ok(codes(audioMismatch.warnings).includes('timeline.mix.duration_mismatch'));
});
