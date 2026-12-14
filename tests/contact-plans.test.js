/**
 * contact-plans.js — selección pura de planos para contact sheet.
 * Sin Chromium, sin disco, sin proyectos reales.
 */
const { test } = require('node:test');
const assert = require('node:assert');
const {
  resolveContactSelection,
  resolveMaxAutoPlans,
  SELECTOR_VERSION,
  DEFAULT_SELECTOR_VERSION,
  DEFAULT_MAX_AUTO_PLANS,
  MAX_AUTO_PLANS_LIMIT
} = require('../kit/contact-plans.js');

function makeProject({ frames = 300, fps = 30, config = {}, timeline = null } = {}) {
  return {
    fps,
    frames,
    config: { elements: {}, ...config },
    timeline
  };
}

function shotsTimeline(shots) {
  return { version: 'v1', fps: 30, total_frames: 300, shots };
}

function frameList(selection) {
  return selection.frames.map(item => item.frame);
}

test('precedencia: --frames > approval_frames array > auto > default legacy', () => {
  const timeline = shotsTimeline([{ id: 's1', start: 0, end: 60 }, { id: 's2', start: 60, end: 120 }]);
  const project = makeProject({
    config: { approval_frames: [{ name: 'x', frame: 10 }, { name: 'y', frame: 20 }] },
    timeline
  });

  const cli = resolveContactSelection(project, { framesArg: '0,30,abc,299' });
  assert.strictEqual(cli.source, 'cli');
  assert.deepStrictEqual(cli.frames.map(item => [item.name, item.frame]), [
    ['01', 0],
    ['02', 30],
    ['04', 299]
  ]);

  const config = resolveContactSelection(project, { framesArg: null });
  assert.strictEqual(config.source, 'config');
  assert.deepStrictEqual(config.frames.map(item => [item.name, item.frame]), [['x', 10], ['y', 20]]);

  const autoProject = makeProject({
    config: { approval_frames: 'auto' },
    timeline
  });
  const auto = resolveContactSelection(autoProject, {});
  assert.strictEqual(auto.source, 'auto');
  assert.strictEqual(auto.selector_version, SELECTOR_VERSION);
  assert.strictEqual(auto.max_auto_plans, DEFAULT_MAX_AUTO_PLANS);
  assert.deepStrictEqual(frameList(auto), [30, 90]);

  const emptyArrayProject = makeProject({ config: { approval_frames: [] }, timeline });
  const viaEmpty = resolveContactSelection(emptyArrayProject, {});
  assert.strictEqual(viaEmpty.source, 'auto');

  const absentProject = makeProject({ config: {}, timeline });
  const viaAbsent = resolveContactSelection(absentProject, {});
  assert.strictEqual(viaAbsent.source, 'auto');

  const noTimeline = resolveContactSelection(makeProject({ config: {} }), {});
  assert.strictEqual(noTimeline.source, 'default');
  assert.strictEqual(noTimeline.selector_version, DEFAULT_SELECTOR_VERSION);
  assert.deepStrictEqual(noTimeline.frames.map(item => [item.name, item.frame]), [
    ['inicio', 0],
    ['medio', 150],
    ['cierre', 299]
  ]);
});

test('max-plans: CLI > config > default, validación estricta 1..24', () => {
  const shots = [0, 1, 2, 3, 4].map(i => ({ id: `s${i}`, start: i * 60, end: i * 60 + 60 }));
  const timeline = shotsTimeline(shots);
  const defaults = resolveContactSelection(makeProject({ timeline }), {});
  assert.strictEqual(defaults.max_auto_plans, 12);
  assert.strictEqual(defaults.frames.length, 5);

  const configured = makeProject({ config: { contact: { max_plans: 2 } }, timeline });
  const fromConfig = resolveContactSelection(configured, {});
  assert.strictEqual(fromConfig.max_auto_plans, 2);
  assert.strictEqual(fromConfig.frames.length, 2);
  assert.deepStrictEqual(frameList(fromConfig), [30, 270]);

  const fromCli = resolveContactSelection(configured, { maxAutoPlans: '3' });
  assert.strictEqual(fromCli.max_auto_plans, 3);
  assert.strictEqual(fromCli.frames.length, 3);
  assert.deepStrictEqual(frameList(fromCli), [30, 150, 270]);

  for (const bad of [0, 25, 'abc', 1.5, -1]) {
    assert.throws(
      () => resolveContactSelection(makeProject({ timeline }), { maxAutoPlans: bad }),
      /entero entre 1 y 24/
    );
  }
  assert.throws(
    () => resolveMaxAutoPlans(makeProject({ config: { contact: { max_plans: 0 } } }), undefined),
    /entero entre 1 y 24/
  );
  assert.strictEqual(MAX_AUTO_PLANS_LIMIT, 24);
});

test('auto con shots: midpoint interior por segmento, orden ascendente y metadatos', () => {
  const timeline = shotsTimeline([
    { id: 's01', act: 'act1', label: 'Apertura', start: 0, end: 60 },
    { id: 's02', act: 'act1', label: 'Desarrollo', start: 60, end: 150 },
    { id: 's03', act: 'act2', label: 'Cierre', start: 150, end: 260 }
  ]);
  const project = makeProject({ timeline });
  const result = resolveContactSelection(project, {});
  assert.strictEqual(result.source, 'auto');
  assert.deepStrictEqual(frameList(result), [30, 105, 205]);
  assert.deepStrictEqual(result.frames.map(item => item.reason), ['segment_midpoint', 'segment_midpoint', 'segment_midpoint']);
  assert.strictEqual(result.frames[0].name, 's01');
  assert.strictEqual(result.frames[0].label, 'Apertura');
  assert.strictEqual(result.frames[0].shot_id, 's01');
  assert.strictEqual(result.frames[0].act_id, 'act1');
  assert.deepStrictEqual(result.warnings, []);
});

test('auto fallback acts y subtitles; subtítulos consecutivos duplicados se omiten', () => {
  const actsProject = makeProject({
    timeline: {
      acts: [
        { id: 'a1', start: 0, end: 100 },
        { id: 'a2', start: 100, end: 200 }
      ]
    }
  });
  const acts = resolveContactSelection(actsProject, {});
  assert.strictEqual(acts.source, 'auto');
  assert.deepStrictEqual(frameList(acts), [50, 150]);
  assert.deepStrictEqual(acts.frames.map(item => item.act_id), ['a1', 'a2']);

  const elements = { subject: { type: 'text', value: 'Nombre' } };
  const subtitlesProject = makeProject({
    config: { elements },
    timeline: {
      subtitles: [
        { start: 0, end: 40, lines: [{ el: 'subject' }] },
        { start: 40, end: 70, lines: [{ el: 'subject' }] },
        { start: 70, end: 120, lines: ['Otro texto'] }
      ]
    }
  });
  const subtitles = resolveContactSelection(subtitlesProject, {});
  assert.strictEqual(subtitles.source, 'auto');
  assert.deepStrictEqual(frameList(subtitles), [20, 95]);
  assert.ok(subtitles.frames.every(item => item.reason === 'segment_midpoint'));
});

test('auto con eventos internos: puntos interiores posteriores, nunca el frame exacto del evento', () => {
  const timeline = shotsTimeline([
    { id: 's1', start: 0, end: 300 }
  ]);
  timeline.subtitles = [
    { start: 20, end: 60, lines: ['A'] },
    { start: 60, end: 90, lines: ['B'] },
    { start: 90, end: 120, lines: ['B'] } // duplicado consecutivo: se omite
  ];
  timeline.cues = [
    { id: 'c1', frame: 100 },
    { id: 'c2', frame: 299 } // a 1 frame del final: sin punto interior válido
  ];
  const project = makeProject({ timeline });
  const result = resolveContactSelection(project, {});
  assert.strictEqual(result.source, 'auto');
  const frames = frameList(result);
  assert.deepStrictEqual(frames, [40, 80, 150, 199]);
  for (const eventFrame of [20, 60, 90, 100, 299]) {
    assert.ok(!frames.includes(eventFrame), `no debe seleccionar el frame exacto del evento ${eventFrame}`);
  }
  // 20 -> [20,60) => 40; 60 -> [60,100) => 80; base [0,300) => 150; 100 -> [100,299) => 199.
  assert.ok(frames.every(frame => frame >= 0 && frame < 300));
  const reasons = new Map(result.frames.map(item => [item.frame, item.reason]));
  assert.strictEqual(reasons.get(40), 'subtitle_change');
  assert.strictEqual(reasons.get(80), 'subtitle_change');
  assert.strictEqual(reasons.get(150), 'segment_midpoint');
  assert.strictEqual(reasons.get(199), 'cue');
  assert.ok(result.frames.every(item => item.frame < 299));
});

test('eventos cercanos a un candidato base se descartan por separación mínima', () => {
  const timeline = shotsTimeline([{ id: 's1', start: 0, end: 100 }]);
  timeline.cues = [{ id: 'c1', frame: 20 }];
  // Base: 50. Evento 20 -> boundary 100 => interior 60; |60-50|=10 < minGap 11 => se descarta.
  const result = resolveContactSelection(makeProject({ timeline }), {});
  assert.deepStrictEqual(frameList(result), [50]);
});

test('cap 1 selecciona un único candidato base; cap >=2 preserva primero y último con warning', () => {
  const timeline = shotsTimeline([0, 1, 2, 3, 4].map(i => ({ id: `s${i}`, start: i * 60, end: i * 60 + 60 })));
  const project = makeProject({ timeline });

  const one = resolveContactSelection(project, { maxAutoPlans: 1 });
  assert.strictEqual(one.frames.length, 1);
  assert.strictEqual(one.frames[0].reason, 'segment_midpoint');
  assert.strictEqual(one.frames[0].frame, 150); // base central representativo
  assert.ok(one.warnings.some(w => /tope de 1/.test(w)));

  const two = resolveContactSelection(project, { maxAutoPlans: 2 });
  assert.deepStrictEqual(frameList(two), [30, 270]);
  assert.strictEqual(two.frames[0].reason, 'segment_midpoint');
  assert.strictEqual(two.frames[1].reason, 'segment_midpoint');
  assert.ok(two.warnings.some(w => /tope de 2/.test(w)));
});

test('prioridad base > eventos al completar el cap', () => {
  const timeline = shotsTimeline([{ id: 's1', start: 0, end: 200 }]);
  timeline.subtitles = [
    { start: 20, end: 40, lines: ['A'] },
    { start: 40, end: 80, lines: ['B'] },
    { start: 80, end: 140, lines: ['C'] },
    { start: 140, end: 180, lines: ['D'] }
  ];
  const project = makeProject({ timeline });
  const result = resolveContactSelection(project, { maxAutoPlans: 3 });
  assert.strictEqual(result.frames.length, 3);
  assert.strictEqual(result.frames.filter(item => item.reason === 'segment_midpoint').length, 1);
  const base = result.frames.find(item => item.reason === 'segment_midpoint');
  assert.strictEqual(base.frame, 100);
  assert.ok(result.warnings.some(w => /tope de 3/.test(w)));
});

test('aproval_frames no array distinto de auto se trata como ausente', () => {
  const timeline = shotsTimeline([{ id: 's1', start: 0, end: 60 }]);
  const project = makeProject({ config: { approval_frames: 'otra-cosa' }, timeline });
  const result = resolveContactSelection(project, {});
  assert.strictEqual(result.source, 'auto');
  assert.deepStrictEqual(frameList(result), [30]);
});
