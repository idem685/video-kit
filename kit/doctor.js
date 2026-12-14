#!/usr/bin/env node
/**
 * Diagnóstico del entorno: Node, Edge/Chrome y FFmpeg.
 * Uso: node kit/doctor.js
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { KIT_ROOT, findFfmpeg, findFfprobe } = require('./project');

const ok = [];
const fail = [];

const major = Number(process.versions.node.split('.')[0]);
if (major >= 20) ok.push(`Node ${process.versions.node}`);
else fail.push(`Node ${process.versions.node} (se necesita 20+)`);

const browsers = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium'
];
const browser = process.env.EDGE_PATH || browsers.find(p => fs.existsSync(p));
if (browser) ok.push(`Navegador: ${browser}`);
else fail.push('No encontré Edge/Chrome. Definí EDGE_PATH o browser.executablePath.');

const ffmpeg = findFfmpeg(null);
const probe = findFfprobe(null);
function version(bin, args) {
  const result = spawnSync(bin, args, { encoding: 'utf8' });
  if (result.status !== 0) return null;
  return `${result.stdout || ''}${result.stderr || ''}`.split('\n')[0].trim();
}
const ffmpegVersion = version(ffmpeg, ['-version']);
if (ffmpegVersion) ok.push(ffmpegVersion);
else fail.push('No encontré FFmpeg. Ver tools/README.md.');
const probeVersion = version(probe, ['-version']);
if (probeVersion) ok.push(probeVersion);
else fail.push('No encontré ffprobe. Ver tools/README.md.');

if (fs.existsSync(path.join(KIT_ROOT, 'node_modules', 'puppeteer-core'))) {
  ok.push('puppeteer-core instalado');
} else {
  fail.push('Falta puppeteer-core. Ejecutá: pnpm install');
}

console.log('video-kit — diagnóstico\n');
for (const line of ok) console.log(`  OK   ${line}`);
for (const line of fail) console.log(`  FALTA ${line}`);
console.log(`\n${ok.length} OK · ${fail.length} pendiente(s)`);
process.exit(fail.length ? 1 : 0);
