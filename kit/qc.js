#!/usr/bin/env node
/**
 * QC en dos modos.
 *
 * MODO RÁPIDO (default, < 1 s): una sola pasada de ffprobe sobre el MP4 más
 *   el MD5 del archivo (lectura, sin decodificar).
 *   Valida existencia, tamaño > 0, resolución y fps esperados, duración
 *   coherente con project.json (±0.05 s por defecto) y pista de audio válida
 *   cuando project.json declara una mezcla. No decodifica frames, no mide
 *   loudness y no genera contact sheet. Es el QC de toda pieza individual,
 *   que además pasa por revisión visual humana.
 *
 * MODO LOTE (--strict / pnpm qc:strict): QC pesado para lotes.
 *   Conserva las pasadas completas: conteo real de frames (-count_frames),
 *   análisis de sonoridad ebur128 (LUFS + true peak), contact sheet y fallas
 *   estrictas de frames/duración/loudness/peak. Pensado para más de 2 videos
 *   en una misma ejecución; no se usa en producciones individuales.
 *
 * Uso:
 *   node kit/qc.js --project projects/mi-video                 # rápido
 *   node kit/qc.js --project projects/mi-video --strict        # lote
 *   node kit/qc.js --project projects/mi-video --video renders/entrega/otro.mp4
 *   node kit/qc.js --project projects/mi-video --contacts true  # hoja también en rápido
 *
 * Umbrales (CLI pisa config `qc` de project.json; defaults entre paréntesis):
 *   --lufs-target        (-14)     integrado objetivo, LUFS
 *   --lufs-tolerance     (1.5)     tolerancia ±, LU
 *   --true-peak-max      (-1.0)    máximo, dBTP
 *   --duration-tolerance (0.05)    tolerancia de duración, segundos
 *
 * En modo rápido el proceso termina con código ≠ 0 si falla resolución, fps,
 * duración, tamaño o la pista de audio esperada. En modo estricto suma frames,
 * loudness y true peak. Sin pista de audio, loudness/peak se registran como no
 * aplicables y no fallan. El QC mide y reporta; nunca modifica el archivo.
 *
 * Determinismo NO forma parte de este script: `kit/check-determinism.js` es un
 * comando separado, opt-in, y nunca corre en el flujo estándar.
 *
 * Telemetría (O1): una línea por corrida en renders/runs.jsonl, con
 *   qc_passes = cantidad de pasadas de decode/ffprobe ejecutadas.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync, execFileSync } = require('child_process');
const { arg, flag, loadProject, computeHashes, findFfmpeg, findFfprobe, startRun } = require('./project');

const project = loadProject();
const strict = flag('strict', false);
const withContacts = flag('contacts', strict);
const qcConfig = (project.config && project.config.qc) || {};
function threshold(cliName, configKey, fallback) {
  const cli = arg(cliName, null);
  const fromCli = cli !== null ? Number(cli) : NaN;
  if (Number.isFinite(fromCli)) return fromCli;
  const fromConfig = Number(qcConfig[configKey]);
  return Number.isFinite(fromConfig) ? fromConfig : fallback;
}
const lufsTarget = threshold('lufs-target', 'lufs_target', -14);
const lufsTolerance = threshold('lufs-tolerance', 'lufs_tolerance', 1.5);
const truePeakMax = threshold('true-peak-max', 'true_peak_max', -1.0);
const durationTolerance = threshold('duration-tolerance', 'duration_tolerance', 0.05);

const run = startRun(project, 'qc', {
  frames_total: project.frames
});
const hashes = computeHashes(project, {});
run.set({ visual_hash: hashes.visual_hash, config_hash: hashes.config_hash });
let qcPasses = 0;

function parseRate(value) {
  if (!value) return null;
  const [num, den] = String(value).split('/').map(Number);
  if (!Number.isFinite(num)) return null;
  if (Number.isFinite(den) && den !== 0) return num / den;
  return num;
}

function main() {
  const video = path.resolve(project.dir, arg('video', project.videoPath));
  const expectsAudio = !!(project.config.audio && project.config.audio.mix);

  if (!fs.existsSync(video)) throw new Error(`No existe el video: ${video}`);
  const fileSize = fs.statSync(video).size;
  if (!fileSize) throw new Error(`El video está vacío (0 bytes): ${video}`);

  const ffmpeg = findFfmpeg(project);
  const ffprobe = findFfprobe(project);

  function probe(file, opts = {}) {
    qcPasses++;
    const args = ['-v', 'error'];
    if (opts.countFrames) args.push('-count_frames');
    args.push('-show_streams', '-show_format', '-of', 'json', file);
    const result = spawnSync(ffprobe, args, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
    if (result.status !== 0) throw new Error(result.stderr || 'ffprobe falló');
    return JSON.parse(result.stdout);
  }

  function loudness(file) {
    qcPasses++;
    const result = spawnSync(ffmpeg, [
      '-hide_banner', '-i', file,
      '-af', 'ebur128=peak=true',
      '-f', 'null', process.platform === 'win32' ? 'NUL' : '/dev/null'
    ], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    const text = `${result.stdout || ''}\n${result.stderr || ''}`;
    const integrated = [...text.matchAll(/I:\s*(-?[\d.,]+|-inf)\s*LUFS/gi)].pop();
    const peak = [...text.matchAll(/Peak:\s*(-?[\d.,]+|-inf)\s*dBFS/gi)].pop();
    const parse = value => (value && !/inf/i.test(value)) ? Number(value.replace(',', '.')) : null;
    return {
      lufs: integrated ? parse(integrated[1]) : null,
      truePeakDbfs: peak ? parse(peak[1]) : null
    };
  }

  function contactSheet(file, outPath) {
    const info = probe(file);
    const duration = Number(info.format.duration || 0);
    const every = Math.max(1, Math.ceil(duration / 24));
    const expected = Math.max(1, Math.ceil(duration / every));
    const cols = Math.min(5, expected);
    const rows = Math.max(1, Math.ceil(expected / cols));
    const filter = [
      `fps=1/${every}`,
      'scale=270:-2',
      `tile=${cols}x${rows}:padding=4:margin=4:color=0x111111`
    ].join(',');
    qcPasses++;
    execFileSync(ffmpeg, [
      '-hide_banner', '-loglevel', 'error', '-y',
      '-i', file, '-vf', filter, '-frames:v', '1', outPath
    ], { stdio: 'pipe' });
    return { path: outPath, every, rows };
  }

  // Una sola pasada de ffprobe: sin -count_frames en modo rápido.
  const info = probe(video, { countFrames: strict });
  const videoStream = info.streams.find(s => s.codec_type === 'video');
  if (!videoStream) throw new Error('Integridad: el archivo no tiene stream de video.');
  const audioStream = info.streams.find(s => s.codec_type === 'audio');
  const frames = strict
    ? Number(videoStream.nb_read_frames || 0)
    : (Number(videoStream.nb_frames) || null);
  const duration = Number(info.format.duration || 0);
  const expected = project.frames;

  // --- Fallas del modo rápido: valen en ambos modos --------------------------
  const fastFailures = [];
  if (videoStream.width !== project.width || videoStream.height !== project.height) {
    fastFailures.push(`Resolución: ${videoStream.width}x${videoStream.height} (esperado ${project.width}x${project.height})`);
  }
  const fps = parseRate(videoStream.avg_frame_rate || videoStream.r_frame_rate);
  if (fps === null) {
    fastFailures.push('FPS no legible en el contenedor.');
  } else if (Math.abs(fps - project.fps) > 0.01) {
    fastFailures.push(`FPS: ${Number(fps.toFixed(3))} (esperado ${project.fps})`);
  }
  if (Math.abs(duration - project.duration) > durationTolerance) {
    fastFailures.push(`Duración: ${duration.toFixed(3)} s (esperado ${project.duration}, tolerancia ±${durationTolerance} s)`);
  }
  if (expectsAudio && !audioStream) {
    fastFailures.push('Falta la pista de audio esperada (project.json → audio.mix).');
  }
  if (audioStream && (!Number(audioStream.sample_rate) || !Number(audioStream.channels))) {
    fastFailures.push('Pista de audio inválida (sample rate o canales ilegibles).');
  }

  // --- Pasadas pesadas: sólo en modo estricto --------------------------------
  let levels = { lufs: null, truePeakDbfs: null };
  if (strict && audioStream) levels = loudness(video);

  const strictFailures = [];
  if (strict) {
    strictFailures.push(...fastFailures);
    if (frames !== expected) strictFailures.push(`Frames: ${frames} (esperado ${expected})`);
    if (audioStream) {
      if (levels.lufs === null) {
        strictFailures.push('Loudness integrado no medible en una pista de audio presente.');
      } else if (Math.abs(levels.lufs - lufsTarget) > lufsTolerance) {
        strictFailures.push(`Loudness: ${levels.lufs} LUFS (objetivo ${lufsTarget} ±${lufsTolerance})`);
      }
      if (levels.truePeakDbfs !== null && levels.truePeakDbfs > truePeakMax) {
        strictFailures.push(`True peak: ${levels.truePeakDbfs} dBTP (máximo ${truePeakMax})`);
      }
    }
  }

  const warnings = [];
  if (!audioStream) warnings.push('Sin pista de audio (loudness/true peak: no aplicable)');
  if (!strict) warnings.push('QC rápido: sin conteo de frames ni análisis de loudness (usar --strict sólo para lotes).');

  // Contact sheet opcional (por defecto sólo en estricto).
  let contacts = null;
  if (withContacts) {
    const previewDir = path.join(project.previewDir, 'qc');
    fs.mkdirSync(previewDir, { recursive: true });
    try {
      contacts = contactSheet(video, path.join(previewDir, 'contact_sheet.png'));
    } catch (error) {
      warnings.push(`Contact sheet: ${error.message.split('\n')[0]}`);
    }
  }

  const report = {
    mode: strict ? 'strict' : 'fast',
    strict,
    project: project.config.name,
    video: path.relative(project.dir, video),
    width: videoStream.width,
    height: videoStream.height,
    fps: videoStream.r_frame_rate,
    frames,
    expected_frames: expected,
    duration_sec: duration,
    expected_duration_sec: project.duration,
    duration_tolerance_sec: durationTolerance,
    video_codec: videoStream.codec_name,
    pix_fmt: videoStream.pix_fmt,
    color_space: videoStream.color_space,
    audio: audioStream ? {
      codec: audioStream.codec_name,
      sample_rate: Number(audioStream.sample_rate),
      channels: audioStream.channels
    } : null,
    audio_expected: expectsAudio,
    loudness_lufs: levels.lufs,
    loudness_measured: strict && !!audioStream,
    loudness_applicable: !!audioStream,
    lufs_target: lufsTarget,
    lufs_tolerance: lufsTolerance,
    true_peak_dbfs: levels.truePeakDbfs,
    true_peak_max_dbfs: truePeakMax,
    size_bytes: Number(info.format.size) || fileSize,
    bitrate_bps: Number(info.format.bit_rate),
    md5: crypto.createHash('md5').update(fs.readFileSync(video)).digest('hex').toUpperCase(),
    fast_failures: fastFailures,
    strict_failures: strictFailures,
    warnings
  };

  fs.mkdirSync(project.qcDir, { recursive: true });
  const reportPath = path.join(project.qcDir, `qc_${path.basename(video, '.mp4')}.json`);
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2));

  console.log(`\n${report.video}  ·  QC ${strict ? 'estricto' : 'rápido (ffprobe)'}`);
  console.log(`  ${frames ? `${frames} frames · ` : ''}${duration.toFixed(3)} s · ${report.width}x${report.height} · ${report.fps}`);
  console.log(`  ${String(report.video_codec).toUpperCase()} ${report.pix_fmt} ${report.color_space || ''}`.trimEnd());
  if (report.audio) console.log(`  Audio ${String(report.audio.codec).toUpperCase()} ${report.audio.sample_rate} Hz · ${report.audio.channels} ch`);
  else if (report.audio_expected) console.log('  Audio: falta la pista esperada');
  if (strict) console.log(`  ${report.loudness_lufs ?? '—'} LUFS · ${report.true_peak_dbfs ?? '—'} dBTP`);
  console.log(`  ${report.size_bytes} bytes · ${report.bitrate_bps} bps · MD5 ${report.md5}`);
  if (report.warnings.length) {
    console.log('\n  Avisos:');
    for (const warning of report.warnings) console.log(`   - ${warning}`);
  }
  if (fastFailures.length) {
    console.log('\n  Fallas:');
    for (const failure of fastFailures) console.log(`   - ${failure}`);
  }
  if (strictFailures.length) {
    console.log('\n  Fallas estrictas:');
    for (const failure of strictFailures) console.log(`   - ${failure}`);
  }
  console.log(`\n  Reporte: ${path.relative(process.cwd(), reportPath)}`);
  if (contacts) console.log(`  Contact sheet: ${path.relative(process.cwd(), contacts.path)}`);

  run.set({ qc_passes: qcPasses });
  const failures = strict ? strictFailures : fastFailures;
  if (failures.length) {
    run.finish('error', { qc_passes: qcPasses, exit_code: 1, error: failures.join('; ') });
    process.exit(1);
  }
  run.finish('ok', { qc_passes: qcPasses });
}

try {
  main();
} catch (err) {
  run.finish('error', { qc_passes: qcPasses, exit_code: 1, error: err.message || String(err) });
  console.error(err.message || err);
  process.exit(1);
}
