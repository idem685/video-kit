/**
 * output-profile.js — contrato de parámetros técnicos compartido encode/QC.
 */
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const profile = require('../kit/output-profile.js');

const ROOT = path.resolve(__dirname, '..');

test('DEFAULT_OUTPUT_PROFILE exporta exactamente el perfil técnico de encode y está congelado', () => {
  assert.deepStrictEqual(profile.DEFAULT_OUTPUT_PROFILE, {
    video_codec: 'h264',
    pix_fmt: 'yuv420p',
    color_space: 'bt709',
    color_primaries: 'bt709',
    color_transfer: 'bt709',
    audio_codec: 'aac',
    audio_sample_rate: 48000,
    audio_channels: 2
  });
  assert.strictEqual(profile.OUTPUT_PROFILE, profile.DEFAULT_OUTPUT_PROFILE);
  assert.strictEqual(profile.VIDEO_CODEC, 'h264');
  assert.strictEqual(profile.PIX_FMT, 'yuv420p');
  assert.strictEqual(profile.COLOR_SPACE, 'bt709');
  assert.strictEqual(profile.COLOR_PRIMARIES, 'bt709');
  assert.strictEqual(profile.COLOR_TRANSFER, 'bt709');
  assert.strictEqual(profile.AUDIO_CODEC, 'aac');
  assert.strictEqual(profile.AUDIO_SAMPLE_RATE, 48000);
  assert.strictEqual(profile.AUDIO_CHANNELS, 2);
  assert.strictEqual(Object.isFrozen(profile.DEFAULT_OUTPUT_PROFILE), true);
  assert.ok(!('crf' in profile.DEFAULT_OUTPUT_PROFILE));
  assert.ok(!('preset' in profile.DEFAULT_OUTPUT_PROFILE));
  assert.ok(!('bitrate' in profile.DEFAULT_OUTPUT_PROFILE));
});

test('encode.js importa las constantes compartidas sin reemplazar el encoder libx264', () => {
  const source = fs.readFileSync(path.join(ROOT, 'kit', 'encode.js'), 'utf8');
  assert.match(source, /require\('\.\/output-profile'\)/);
  assert.match(source, /'-c:v', 'libx264'/);
  assert.match(source, /'-pix_fmt', PIX_FMT/);
  assert.match(source, /'-colorspace', COLOR_SPACE/);
  assert.match(source, /'-color_primaries', COLOR_PRIMARIES/);
  assert.match(source, /'-color_trc', COLOR_TRANSFER/);
  assert.match(source, /'-c:a', AUDIO_CODEC/);
  assert.match(source, /'-ar', String\(AUDIO_SAMPLE_RATE\)/);
  assert.match(source, /'-ac', String\(AUDIO_CHANNELS\)/);
});
