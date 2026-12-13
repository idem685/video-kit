#!/usr/bin/env node
/**
 * QC técnico genérico: stream, frames, duración, loudness, true peak, MD5.
 *
 * Uso:
 *   node kit/qc.js --project projects/mi-video
 *   node kit/qc.js --project projects/mi-video --video renders/entrega/otro.mp4
 *   node kit/qc.js --project projects/mi-video --contacts false
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync, execFileSync } = require('child_process');
const { arg, flag, loadProject, findFfmpeg, findFfprobe } = require('./project');

const project = loadProject();
const video = path.resolve(project.dir, arg('video', project.videoPath));
const withContacts = flag('contacts', true);

if (!fs.existsSync(video)) throw new Error(`No existe el video: ${video}`);

const ffmpeg = findFfmpeg(project);
const ffprobe = findFfprobe(project);

function probe(file) {
  const result = spawnSync(ffprobe, [
    '-v', 'error', '-count_frames',
    '-show_streams', '-show_format', '-of', 'json', file
  ], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  if (result.status !== 0) throw new Error(result.stderr || 'ffprobe falló');
  return JSON.parse(result.stdout);
}

function loudness(file) {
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
  execFileSync(ffmpeg, [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-i', file, '-vf', filter, '-frames:v', '1', outPath
  ], { stdio: 'pipe' });
  return { path: outPath, every, rows };
}

const info = probe(video);
const videoStream = info.streams.find(s => s.codec_type === 'video');
const audioStream = info.streams.find(s => s.codec_type === 'audio');
const levels = loudness(video);
const frames = Number(videoStream.nb_read_frames || 0);
const duration = Number(info.format.duration || 0);
const expected = project.frames;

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
  video_codec: videoStream.codec_name,
  pix_fmt: videoStream.pix_fmt,
  color_space: videoStream.color_space,
  audio: audioStream ? {
    codec: audioStream.codec_name,
    sample_rate: Number(audioStream.sample_rate),
    channels: audioStream.channels
  } : null,
  loudness_lufs: levels.lufs,
  true_peak_dbfs: levels.truePeakDbfs,
  size_bytes: Number(info.format.size),
  bitrate_bps: Number(info.format.bit_rate),
  md5: md5(video),
  warnings: []
};

if (frames !== expected) report.warnings.push(`Frames: ${frames} (esperado ${expected})`);
if (Math.abs(duration - project.duration) > 0.05) report.warnings.push(`Duración: ${duration.toFixed(3)} s (esperado ${project.duration})`);
if (!audioStream) report.warnings.push('Sin pista de audio');

fs.mkdirSync(project.qcDir, { recursive: true });
const reportPath = path.join(project.qcDir, `qc_${path.basename(video, '.mp4')}.json`);
fs.writeFileSync(reportPath, JSON.stringify(report, null, 2));

let contacts = null;
if (withContacts) {
  const previewDir = path.join(project.previewDir, 'qc');
  fs.mkdirSync(previewDir, { recursive: true });
  try {
    contacts = contactSheet(video, path.join(previewDir, 'contact_sheet.png'));
  } catch (error) {
    report.warnings.push(`Contact sheet: ${error.message.split('\n')[0]}`);
  }
}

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
console.log(`\n  Reporte: ${path.relative(process.cwd(), reportPath)}`);
if (contacts) console.log(`  Contact sheet: ${path.relative(process.cwd(), contacts.path)}`);
