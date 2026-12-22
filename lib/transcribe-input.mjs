// What the transcribe page takes in: a file with sound in it (a recording, a
// video, a screen recording), or a take from the microphone. The limits and
// the checks that need no browser are here.

// A phone's screen recording runs to about a hundred megabytes a minute. The
// whole file is read into memory, so this is as far as it goes.
export const MAX_FILE_BYTES = 400 * 1024 * 1024;
// Decoded sound takes about 23 MB a minute, whatever the file weighed.
export const MAX_FILE_SECONDS = 10 * 60;
export const MAX_RECORD_SECONDS = 120;

const AUDIO = /\.(mp3|m4a|wav|flac|ogg|oga|aac|opus)$/i;
const VIDEO = /\.(mp4|m4v|mov|webm|mkv)$/i;
export const ACCEPT = 'audio/*,video/*,.mp3,.m4a,.wav,.flac,.ogg,.aac,.opus,.mp4,.m4v,.mov,.webm,.mkv';

// 'audio' or 'video', or null for a file the page has no use for. The name
// decides when the browser gives no type, as it does for some .mov and .mkv files.
export function kindOf({ type = '', name = '' } = {}) {
  if (type.startsWith('audio/')) return 'audio';
  if (type.startsWith('video/')) return 'video';
  if (VIDEO.test(name)) return 'video';
  return AUDIO.test(name) ? 'audio' : null;
}

// Why a file is turned away before it is decoded, or '' when it may go on.
// `seconds` is null when the browser could not tell how long it plays.
export function fileRefusal({ size, seconds, kind }) {
  if (size > MAX_FILE_BYTES) {
    return `文件有 ${Math.round(size / 1024 / 1024)} MB，太大了。请先剪短到 ${MAX_FILE_BYTES / 1024 / 1024} MB 以内`
      + (kind === 'video' ? '，或者只导出声音。' : '。');
  }
  if (seconds > MAX_FILE_SECONDS) return `这段有 ${Math.round(seconds / 60)} 分钟，太长了。请先剪到 ${MAX_FILE_SECONDS / 60} 分钟以内。`;
  return '';
}

// Below this peak a take is the room and the microphone's own hiss, nothing played.
const SILENT = 0.003;

// A microphone with the browser's automatic gain switched off can come in very
// quiet or too hot. What to tell someone about the take they just made, or ''.
export function takeAdvice(samples) {
  let peak = 0;
  let pinned = 0;
  for (let i = 0; i < samples.length; i++) {
    const level = Math.abs(samples[i]);
    if (level > peak) peak = level;
    if (level >= 0.985) pinned++;
  }
  if (peak < SILENT) return '几乎没录到声音。看看系统里选的是不是对的麦克风，再录一次。';
  if (pinned > samples.length / 2000) return '这段录音破音了（声音太大）。离麦克风远一点再录，会扒得更准。';
  if (peak < 0.08) return '录到的声音偏小。离乐器近一点再录，会扒得更准。';
  return '';
}

// With automatic gain off, a take can peak far below what a file would. The
// detector finds fewer notes in a quiet recording (9% fewer at a fiftieth of
// full level, on the page's test guitar), so a quiet take is brought up to this
// peak. It is the same gain throughout, so nothing about the playing changes.
const TAKE_PEAK = 0.7;
const MAX_TAKE_GAIN = 40;
// What to multiply a take by: 1 for one loud enough already, or with nothing in it.
export function takeGain(samples) {
  let peak = 0;
  for (let i = 0; i < samples.length; i++) peak = Math.max(peak, Math.abs(samples[i]));
  return peak < SILENT || peak >= TAKE_PEAK ? 1 : Math.min(MAX_TAKE_GAIN, TAKE_PEAK / peak);
}

// A take's samples arrive in blocks; one array of them, cut at `limit` samples.
export function joinBlocks(blocks, limit = Infinity) {
  const length = Math.min(limit, blocks.reduce((sum, block) => sum + block.length, 0));
  const out = new Float32Array(length);
  let at = 0;
  for (const block of blocks) {
    if (at >= length) break;
    const part = at + block.length > length ? block.subarray(0, length - at) : block;
    out.set(part, at);
    at += part.length;
  }
  return out;
}
