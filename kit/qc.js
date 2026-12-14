#!/usr/bin/env node
/**
 * QC técnico genérico: stream, frames, duración, loudness, true peak, MD5.
 *
 * Uso:
 *   node kit/qc.js --project projects/mi-video
 *   node kit/qc.js --project projects/mi-video --video renders/entrega/otro.mp4
 *   node kit/qc.js --project projects/mi-video --contacts false
 *   node kit/qc.js --project projects/mi-video --strict   (exit 1 si hay fallas)
 *
 * Umbrales (CLI pisa config `qc` de project.json; defaults entre paréntesis):
 *   --lufs-target        (-14)     integrado objetivo, LUFS
 *   --lufs-tolerance     (1.5)     tolerancia ±, LU
 *   --true-peak-max      (-1.0)    máximo, dBTP
 *   --duration-tolerance (0.05)    tolerancia de duración, segundos
 *
 * En modo estricto el proceso termina con código ≠ 0 si: la cantidad de
 * frames no coincide, la duración sale de la tolerancia, hay un problema
 * crítico de integridad, el loudness integrado queda fuera del objetivo o
 * el true peak supera el máximo. Si el video no tiene pista de audio, la
 * medición de loudness/peak se registra como no aplicable y no falla por
 * ese motivo. El QC mide y reporta; nunca modifica el archivo.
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

function main() {
  const video = path.resolve(project.dir, arg('video', project.videoPath));
  const withContacts = flag('contacts', true);

  if (!fs.existsSync(video)) throw new Error(`No existe el video: ${video}`);

  const ffmpeg = findFfmpeg(project);
  const ffprobe = findFfprobe(project);

  function probe(file) {
    qcPasses++;
    const result = spawnSync(ffprobe, [
      '-v', 'error', '-count_frames',
      '-show_streams', '-show_format', '-of', 'json', file
    ], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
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

  function md5(file) {
    return crypto.createHash('md5').update(fs.readFileSync(file)).digest('hex').toUpperCase();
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

  const info = probe(video);
  const videoStream = info.streams.find(s => s.codec_type === 'video');
  if (!videoStream) throw new Error('Integridad: el archivo no tiene stream de video.');
  const audioStream = info.streams.find(s => s.codec_type === 'audio');
  const levels = audioStream ? loudness(video) : { lufs: null, truePeakDbfs: null };
  const frames = Number(videoStream.nb_read_frames || 0);
  const duration = Number(info.format.duration || 0);
  const expected = project.frames;

  const warnings = [];
  if (frames !== expected) warnings.push(`Frames: ${frames} (esperado ${expected})`);
  if (Math.abs(duration - project.duration) > durationTolerance) {
    warnings.push(`Duración: ${duration.toFixed(3)} s (esperado ${project.duration}, tolerancia ±${durationTolerance} s)`);
  }
  if (!audioStream) warnings.push('Sin pista de audio (loudness/true peak: no aplicable)');

  // Contact sheet antes de escribir el reporte, para que sus warnings queden.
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

  const strictFailures = [];
  if (frames !== expected) strictFailures.push(`Frames: ${frames} (esperado ${expected})`);
  if (Math.abs(duration - project.duration) > durationTolerance) {
    strictFailures.push(`Duración: ${duration.toFixed(3)} s (esperado ${project.duration}, tolerancia ±${durationTolerance} s)`);
  }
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

  const report = {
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
    loudness_lufs: levels.lufs,
    loudness_applicable: !!audioStream,
    lufs_target: lufsTarget,
    lufs_tolerance: lufsTolerance,
    true_peak_dbfs: levels.truePeakDbfs,
    true_peak_max_dbfs: truePeakMax,
    size_bytes: Number(info.format.size),
    bitrate_bps: Number(info.format.bit_rate),
    md5: md5(video),
    strict_failures: strictFailures,
    warnings
  };

  fs.mkdirSync(project.qcDir, { recursive: true });
  const reportPath = path.join(project.qcDir, `qc_${path.basename(video, '.mp4')}.json`);
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2));

  console.log(`\n${report.video}`);
  console.log(`  ${frames} frames · ${duration.toFixed(3)} s · ${report.width}x${report.height} · ${report.fps}`);
  console.log(`  ${String(report.video_codec).toUpperCase()} ${report.pix_fmt} ${report.color_space || ''}`.trimEnd());
  if (report.audio) console.log(`  Audio ${String(report.audio.codec).toUpperCase()} ${report.audio.sample_rate} Hz · ${report.audio.channels} ch`);
  console.log(`  ${report.loudness_lufs ?? '—'} LUFS · ${report.true_peak_dbfs ?? '—'} dBTP`);
  console.log(`  ${report.size_bytes} bytes · ${report.bitrate_bps} bps`);
  console.log(`  MD5 ${report.md5}`);
  if (report.warnings.length) {
    console.log('\n  Avisos:');
    for (const warning of report.warnings) console.log(`   - ${warning}`);
  }
  if (strictFailures.length) {
    console.log('\n  Fallas estrictas:');
    for (const failure of strictFailures) console.log(`   - ${failure}`);
  }
  console.log(`\n  Reporte: ${path.relative(process.cwd(), reportPath)}`);
  if (contacts) console.log(`  Contact sheet: ${path.relative(process.cwd(), contacts.path)}`);

  run.set({ qc_passes: qcPasses });
  if (strict && strictFailures.length) {
    run.finish('error', { qc_passes: qcPasses, exit_code: 1, error: strictFailures.join('; ') });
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
