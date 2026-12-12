// Shorts kapağı (1080x1920 PNG): videodan bir kare + başlık + logo.
// YouTube ana sayfada dikey kapakları 4:5 kırpabildiği için yazı ve logo ortadaki 4:5 alanda tutulur
// (y: 285 – 1635). Bu alan önizlemede kesikli çizgiyle gösterilir.
import { HOOK_PRESETS } from './subs.js';

export const W = 1080, H = 1920;
export const SAFE = { top: 285, bottom: 1635 };
export const LAYOUTS = { tam: 'Tam ekran kare', bulanik: 'Bulanık + kare', duz: 'Düz renk' };
const FONT = '"Video Montserrat", "Plus Jakarta Sans", sans-serif';

// Vurgulu kelime rengi (*kelime*): stilin zeminine göre okunur bir renk
const HL = { koyu: '#ffd23f', beyaz: '#128a88', sari: '#13294b', turkuaz: '#ffd23f', kenar: '#ffd23f', sariKenar: '#ffffff' };

export async function ensureFont() {
  try { await document.fonts.load(`800 100px ${FONT}`); } catch { /* yedek yazı tipi kullanılır */ }
}

// ---------- Videodan kare ----------
let vid = null, vidFile = null, vidUrl = null;
export async function grabFrame(file, t) {
  if (vidFile !== file) {
    if (vidUrl) URL.revokeObjectURL(vidUrl);
    vid = document.createElement('video');
    vid.muted = true; vid.preload = 'auto'; vid.playsInline = true;
    vidUrl = URL.createObjectURL(file); vidFile = file;
    vid.src = vidUrl;
    await new Promise((res, rej) => { vid.onloadeddata = res; vid.onerror = () => rej(new Error('Video bu tarayıcıda açılamadı.')); });
  }
  await new Promise(res => {
    const done = () => { vid.removeEventListener('seeked', done); res(); };
    vid.addEventListener('seeked', done);
    vid.currentTime = Math.max(0, Math.min(t, (vid.duration || t) - 0.05));
  });
  const c = document.createElement('canvas');
  c.width = vid.videoWidth; c.height = vid.videoHeight;
  c.getContext('2d').drawImage(vid, 0, 0);
  return c;
}

/** Kesit içindeki zamanı (0..toplam) uzun videodaki zamana çevirir */
export function clipTimeToSource(ranges, t) {
  for (const [a, b] of ranges) { if (t <= b - a) return a + t; t -= b - a; }
  const last = ranges.at(-1); return last ? last[1] : 0;
}

// ---------- Çizim yardımcıları ----------
function drawCoverImage(ctx, img, x, y, w, h) {
  const r = Math.max(w / img.width, h / img.height);
  const sw = w / r, sh = h / r;
  ctx.drawImage(img, (img.width - sw) / 2, (img.height - sh) / 2, sw, sh, x, y, w, h);
}
function blurred(img, w, h) {
  // Küçültüp büyütme: her tarayıcıda çalışan hafif bulanıklık; destekleniyorsa filter ile güçlendirilir
  const s = document.createElement('canvas'); s.width = 54; s.height = 96;
  const sc = s.getContext('2d'); drawCoverImage(sc, img, 0, 0, 54, 96);
  const b = document.createElement('canvas'); b.width = w; b.height = h;
  const bc = b.getContext('2d'); bc.imageSmoothingQuality = 'high';
  if ('filter' in bc) bc.filter = 'blur(12px)';
  bc.drawImage(s, -20, -20, w + 40, h + 40);
  return b;
}
function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}

/** "*kelime*" işaretli metni satırlara böler: [[{t, hl}]] */
function layoutText(ctx, text, size, maxW) {
  ctx.font = `800 ${size}px ${FONT}`;
  const lines = [];
  for (const para of String(text).split('\n')) {
    const words = []; let hl = false;
    for (const raw of para.split(/\s+/).filter(Boolean)) {
      let w = raw; const start = w.startsWith('*'); if (start) { hl = true; w = w.slice(1); }
      const end = w.endsWith('*'); if (end) w = w.slice(0, -1);
      if (w) words.push({ t: w, hl });
      if (end) hl = false;
    }
    let cur = [];
    for (const w of words) {
      const test = [...cur, w].map(x => x.t).join(' ');
      if (cur.length && ctx.measureText(test).width > maxW) { lines.push(cur); cur = [w]; } else cur.push(w);
    }
    if (cur.length) lines.push(cur);
  }
  return lines;
}

/** Başlığı kutuya sığdırır (büyükten küçüğe dener), ortalanmış çizer; kapladığı yüksekliği döndürür */
function drawTitle(ctx, text, preset, { cx, top, maxW, maxH, maxSize = 128, minSize = 56 }) {
  const p = HOOK_PRESETS[preset] || HOOK_PRESETS.koyu;
  let size = maxSize, lines;
  for (; size >= minSize; size -= 4) {
    lines = layoutText(ctx, text, size, maxW);
    if (lines.length * size * 1.22 <= maxH && lines.length <= 5) break;
  }
  const lh = size * 1.22, padX = size * 0.32, padY = size * 0.12;
  ctx.font = `800 ${size}px ${FONT}`; ctx.textBaseline = 'middle';
  lines.forEach((line, i) => {
    const y = top + i * lh + lh / 2;
    const full = line.map(w => w.t).join(' ');
    const lw = ctx.measureText(full).width;
    let x = cx - lw / 2;
    if (p.box) {
      ctx.fillStyle = p.css.background;
      roundRect(ctx, x - padX, y - lh / 2 + padY / 2, lw + padX * 2, lh - padY, size * 0.16); ctx.fill();
    }
    for (const [j, w] of line.entries()) {
      const piece = w.t + (j < line.length - 1 ? ' ' : '');
      if (!p.box) {
        ctx.lineJoin = 'round'; ctx.lineWidth = size * 0.16; ctx.strokeStyle = '#000';
        ctx.shadowColor = 'rgba(0,0,0,.45)'; ctx.shadowBlur = size * 0.25; ctx.shadowOffsetY = size * 0.05;
        ctx.strokeText(piece, x, y);
        ctx.shadowColor = 'transparent';
      }
      ctx.fillStyle = w.hl ? (HL[preset] || '#ffd23f') : p.css.color;
      ctx.fillText(piece, x, y);
      x += ctx.measureText(piece).width;
    }
  });
  return lines.length * lh;
}

/**
 * o: { frame: canvas|null, layout, text, preset, logo: Image|null, showLogo, channel, showChannel, guide }
 */
export function drawCover(canvas, o) {
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext('2d');
  ctx.textAlign = 'left';
  const navy = () => { const g = ctx.createLinearGradient(0, 0, W, H); g.addColorStop(0, '#13294b'); g.addColorStop(1, '#0e5a63'); ctx.fillStyle = g; ctx.fillRect(0, 0, W, H); };
  const frame = o.frame;
  let titleTop = SAFE.top + 200, titleMaxH = 560, frameY = null;

  if (o.layout === 'tam' && frame) {
    drawCoverImage(ctx, frame, 0, 0, W, H);
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, 'rgba(0,0,0,.55)'); g.addColorStop(.35, 'rgba(0,0,0,.05)'); g.addColorStop(.55, 'rgba(0,0,0,.15)'); g.addColorStop(1, 'rgba(0,0,0,.75)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    titleTop = 1020; titleMaxH = 560;
  } else {
    if (o.layout === 'bulanik' && frame) { ctx.drawImage(blurred(frame, W, H), 0, 0); ctx.fillStyle = 'rgba(0,0,0,.35)'; ctx.fillRect(0, 0, W, H); }
    else navy();
    if (frame) {
      const fh = Math.round(W * frame.height / frame.width);
      frameY = 1000;
      ctx.save(); ctx.shadowColor = 'rgba(0,0,0,.5)'; ctx.shadowBlur = 40;
      drawCoverImage(ctx, frame, 0, frameY, W, Math.min(fh, 620)); ctx.restore();
      titleTop = SAFE.top + 200; titleMaxH = frameY - titleTop - 40;
    } else { titleTop = 700; titleMaxH = 700; }
  }

  // Logo (üstte, güvenli alanın içinde)
  if (o.showLogo && o.logo) {
    const maxW = 420, maxH = 150;
    const r = Math.min(maxW / o.logo.width, maxH / o.logo.height, 1.5);
    const w = o.logo.width * r, h = o.logo.height * r;
    ctx.drawImage(o.logo, (W - w) / 2, SAFE.top + 20, w, h);
  }

  drawTitle(ctx, o.text || '', o.preset, { cx: W / 2, top: titleTop, maxW: 940, maxH: titleMaxH });

  if (o.showChannel && o.channel) {
    ctx.font = `800 44px ${FONT}`; ctx.textBaseline = 'middle';
    const tw = ctx.measureText(o.channel).width, y = SAFE.bottom - 50;
    ctx.fillStyle = 'rgba(0,0,0,.55)'; roundRect(ctx, (W - tw) / 2 - 30, y - 38, tw + 60, 76, 38); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.fillText(o.channel, (W - tw) / 2, y + 2);
  }

  if (o.guide) {
    ctx.save(); ctx.setLineDash([24, 18]); ctx.lineWidth = 6; ctx.strokeStyle = 'rgba(255,210,63,.9)';
    ctx.strokeRect(8, SAFE.top, W - 16, SAFE.bottom - SAFE.top); ctx.restore();
  }
}

/** Logo dosyasını en fazla 600 px'e küçültüp PNG data URL yapar (şeffaflık korunur) */
export async function logoToDataUrl(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await loadImage(url);
    const r = Math.min(1, 600 / Math.max(img.width, img.height));
    const c = document.createElement('canvas'); c.width = Math.round(img.width * r); c.height = Math.round(img.height * r);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/png');
  } finally { URL.revokeObjectURL(url); }
}
export function loadImage(src) {
  return new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('Görsel açılamadı.')); i.src = src; });
}
