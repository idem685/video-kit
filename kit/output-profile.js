/**
 * output-profile.js — perfil técnico de salida compartido por encode y QC.
 *
 * Estos valores describen el stream que produce kit/encode.js (ffprobe:
 * video_codec "h264", pix_fmt "yuv420p", BT.709 y audio AAC 48 kHz estéreo).
 * No incluye el encoder (libx264), el CRF/preset ni el bitrate: esos siguen
 * siendo parámetros libres de encode.
 */
const VIDEO_CODEC = 'h264';
const PIX_FMT = 'yuv420p';
const COLOR_SPACE = 'bt709';
const COLOR_PRIMARIES = 'bt709';
const COLOR_TRANSFER = 'bt709';
const AUDIO_CODEC = 'aac';
const AUDIO_SAMPLE_RATE = 48000;
const AUDIO_CHANNELS = 2;

const DEFAULT_OUTPUT_PROFILE = Object.freeze({
  video_codec: VIDEO_CODEC,
  pix_fmt: PIX_FMT,
  color_space: COLOR_SPACE,
  color_primaries: COLOR_PRIMARIES,
  color_transfer: COLOR_TRANSFER,
  audio_codec: AUDIO_CODEC,
  audio_sample_rate: AUDIO_SAMPLE_RATE,
  audio_channels: AUDIO_CHANNELS
});

module.exports = {
  VIDEO_CODEC,
  PIX_FMT,
  COLOR_SPACE,
  COLOR_PRIMARIES,
  COLOR_TRANSFER,
  AUDIO_CODEC,
  AUDIO_SAMPLE_RATE,
  AUDIO_CHANNELS,
  OUTPUT_PROFILE: DEFAULT_OUTPUT_PROFILE,
  DEFAULT_OUTPUT_PROFILE
};
