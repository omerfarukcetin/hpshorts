// Tarayıcıda dikey Shorts üretimi (ffmpeg.wasm). Video dosyası bilgisayardan çıkmaz;
// WORKERFS ile bağlanır, belleğe tamamen kopyalanmaz.
import { FFmpeg } from './vendor/ffmpeg/index.js';
import { buildAss, VIDEO_FONT } from './subs.js';

let ff = null;
let loading = null;
let mounted = null;            // { file }
let logHook = null;

const abs = p => new URL(p, document.baseURI).href;

export async function ensureLoaded(onStatus) {
  if (ff) return ff;
  if (loading) return loading;
  loading = (async () => {
    onStatus?.('Video motoru indiriliyor (ilk seferde ~30 MB)…');
    const f = new FFmpeg();
    f.on('log', ({ message }) => logHook?.(message));
    await f.load({ coreURL: abs('js/vendor/core/ffmpeg-core.js'), wasmURL: abs('js/vendor/core/ffmpeg-core.wasm') });
    await f.createDir('/fonts');
    const font = new Uint8Array(await (await fetch(abs(VIDEO_FONT.file))).arrayBuffer());
    await f.writeFile('/fonts/video.ttf', font);
    await f.createDir('/in');
    ff = f;
    return f;
  })();
  try { return await loading; } finally { loading = null; }
}

async function mountSource(file) {
  if (mounted?.file === file) return;
  if (mounted) { try { await ff.unmount('/in'); } catch { /* */ } }
  await ff.mount('WORKERFS', { files: [file] }, '/in');
  mounted = { file };
}

/** Çalışan işlemi durdurur; motor bir sonraki işte yeniden yüklenir. */
export function cancel() {
  if (ff) { try { ff.terminate(); } catch { /* */ } }
  ff = null; mounted = null;
}

export const QUALITY = {
  hizli: { w: 720, h: 1280, preset: 'ultrafast', crf: 24, label: 'Hızlı (720p)' },
  yuksek: { w: 1080, h: 1920, preset: 'veryfast', crf: 21, label: 'Yüksek (1080p)' },
};

/**
 * clip: { ranges:[[a,b]...], hook }, file: File, cues: altyazılar
 * opts: { mode, quality, hookSeconds, subStyle }
 * onProgress(oran 0..1, metin)
 * → Blob (video/mp4)
 */
export async function render(clip, file, cues, opts, onProgress) {
  const f = await ensureLoaded(t => onProgress?.(0, t));
  await mountSource(file);
  const q = QUALITY[opts.quality] || QUALITY.hizli;
  const W = q.w, H = q.h;

  const ranges = clip.ranges;
  const total = ranges.reduce((t, [a, b]) => t + b - a, 0);
  const base = Math.max(0, Math.min(...ranges.map(r => r[0])) - 2);
  const last = Math.max(...ranges.map(r => r[1]));

  await f.writeFile('/k.ass', buildAss(clip, cues, opts));

  const parts = []; let labels = '';
  ranges.forEach(([a, b], i) => {
    const s = (a - base).toFixed(3), e = (b - base).toFixed(3);
    parts.push(`[0:v]trim=start=${s}:end=${e},setpts=PTS-STARTPTS[v${i}]`);
    parts.push(`[0:a]atrim=start=${s}:end=${e},asetpts=PTS-STARTPTS[a${i}]`);
    labels += `[v${i}][a${i}]`;
  });
  parts.push(`${labels}concat=n=${ranges.length}:v=1:a=1[v][a]`);
  if (opts.mode === 'crop') {
    parts.push(`[v]scale=-2:${H},crop=${W}:${H}[dik]`);
  } else {
    parts.push('[v]split[v1][v2]');
    parts.push(`[v1]scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},scale=${W / 4}:${H / 4},boxblur=8:2,scale=${W}:${H},eq=brightness=-0.12[bg]`);
    parts.push(`[v2]scale=${W}:-2[fg]`);
    parts.push('[bg][fg]overlay=(W-w)/2:(H-h)/2[dik]');
  }
  parts.push('[dik]subtitles=/k.ass:fontsdir=/fonts,setsar=1,fps=30[out]');

  const errors = [];
  logHook = msg => {
    const m = msg.match(/time=(\d+):(\d+):([\d.]+)/);
    if (m) {
      const t = +m[1] * 3600 + +m[2] * 60 + +m[3];
      onProgress?.(Math.min(0.99, t / total), `Kodlanıyor… ${Math.round(Math.min(1, t / total) * 100)}%`);
    }
    if (/error|invalid|no such|failed/i.test(msg) && !/^\s*$/.test(msg)) errors.push(msg);
  };
  onProgress?.(0, 'Hazırlanıyor…');
  const name = '/in/' + file.name;
  try {
    const rc = await f.exec([
      '-hide_banner', '-ss', base.toFixed(3), '-t', (last - base + 1).toFixed(3), '-i', name,
      '-filter_complex', parts.join(';'),
      '-map', '[out]', '-map', '[a]',
      '-c:v', 'libx264', '-preset', q.preset, '-crf', String(q.crf), '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', '/out.mp4',
    ]);
    if (rc !== 0) throw new Error('Video üretilemedi. ' + (errors.slice(-2).join(' ') || `Kod: ${rc}`));
    const data = await f.readFile('/out.mp4');
    await f.deleteFile('/out.mp4');
    onProgress?.(1, 'Hazır');
    return new Blob([data], { type: 'video/mp4' });
  } finally {
    logHook = null;
  }
}

/** Seçilen video dosyasının süresi (saniye) — tarayıcının kendi oynatıcısıyla */
export function probeDuration(file) {
  return new Promise(resolve => {
    const v = document.createElement('video');
    const url = URL.createObjectURL(file);
    v.preload = 'metadata';
    v.onloadedmetadata = () => { resolve(v.duration || 0); URL.revokeObjectURL(url); };
    v.onerror = () => { resolve(0); URL.revokeObjectURL(url); };
    v.src = url;
  });
}
