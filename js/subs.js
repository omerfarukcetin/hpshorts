// Altyazı okuma (SRT / VTT / SBV) ve video için ASS (kanca + altyazı) üretimi.

const TIME_RE = /(?:(\d+):)?(\d+):(\d+)(?:[,.](\d+))?\s*(?:-->|,)\s*(?:(\d+):)?(\d+):(\d+)(?:[,.](\d+))?/;
const toSec = (h, m, s, ms) => (+h || 0) * 3600 + +m * 60 + +s + Number(String(ms || '0').padEnd(3, '0').slice(0, 3)) / 1000;

/** Ham altyazı metni → [{start, end, text}] (zamana göre sıralı) */
export function parseSubs(raw) {
  const text = String(raw || '').replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  const cues = [];
  for (const block of text.trim().split(/\n\s*\n/)) {
    const lines = block.split('\n');
    const i = lines.findIndex(l => TIME_RE.test(l));
    if (i < 0) continue;
    const g = lines[i].match(TIME_RE).slice(1);
    const start = toSec(...g.slice(0, 4)), end = toSec(...g.slice(4, 8));
    const t = lines.slice(i + 1).join(' ').replace(/<[^>]+>/g, '').replace(/\{[^}]*\}/g, '').replace(/\s+/g, ' ').trim();
    if (t && end > start) cues.push({ start, end, text: t });
  }
  cues.sort((a, b) => a.start - b.start);
  return cues;
}

/** Dosyayı farklı kodlamaları deneyerek metne çevirir */
export async function readSubFile(file) {
  const buf = new Uint8Array(await file.arrayBuffer());
  if ((buf[0] === 0xff && buf[1] === 0xfe) || (buf[0] === 0xfe && buf[1] === 0xff))
    return new TextDecoder(buf[0] === 0xff ? 'utf-16le' : 'utf-16be').decode(buf);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); }
  catch { return new TextDecoder('windows-1254').decode(buf); }
}

/** Gemini'nin verdiği aralığı cümle sınırlarına oturtur: başlangıç → o anı kapsayan altyazının başı, bitiş → sonu */
export function snapRange([a, b], cues) {
  if (!cues.length) return [a, b];
  const startCue = cues.find(c => c.end > a + 0.2) || cues[0];
  let endCue = startCue;
  for (const c of cues) { if (c.start < b - 0.2) endCue = c; else break; }
  const s = Math.min(startCue.start, a), e = Math.max(endCue.end, startCue.end);
  return [Math.round(s * 10) / 10, Math.round(e * 10) / 10];
}

/** Bir kesit aralıklarına düşen altyazılar (yeni zamanlarla, arka arkaya eklenmiş) */
export function cuesForRanges(cues, ranges) {
  const out = []; let offset = 0;
  for (const [a, b] of ranges) {
    for (const c of cues) {
      if (c.end <= a || c.start >= b) continue;
      const s = offset + Math.max(c.start, a) - a, e = offset + Math.min(c.end, b) - a;
      if (e - s >= 0.15) out.push({ start: s, end: e, text: c.text });
    }
    offset += b - a;
  }
  return out;
}

/** Aralık metni (Gemini'ye ve ekrana) */
export function transcriptText(cues, maxChars = 120000) {
  let s = '';
  for (const c of cues) {
    const m = Math.floor(c.start / 60), sec = Math.floor(c.start % 60);
    const line = `[${m}:${String(sec).padStart(2, '0')}] ${c.text}\n`;
    if (s.length + line.length > maxChars) break;
    s += line;
  }
  return s;
}

// ---------- ASS ----------
export const VIDEO_FONT = { file: 'fonts/video-montserrat-extrabold.ttf', family: 'Montserrat ExtraBold' };

const assTime = t => {
  t = Math.max(0, t);
  const h = Math.floor(t / 3600), m = Math.floor(t % 3600 / 60), s = (t % 60).toFixed(2).padStart(5, '0');
  return `${h}:${String(m).padStart(2, '0')}:${s}`;
};
const assText = s => String(s).replace(/[{}]/g, '').replace(/\\/g, '').replace(/\n/g, '\\N');

/** Uzun altyazıyı 3-5 kelimelik parçalara böler; süre karakter sayısına göre paylaştırılır */
function chunkCue(c, maxWords) {
  const words = c.text.split(' ');
  if (words.length <= maxWords) return [c];
  const n = Math.ceil(words.length / maxWords), size = Math.ceil(words.length / n);
  const parts = [];
  for (let i = 0; i < words.length; i += size) parts.push(words.slice(i, i + size).join(' '));
  const total = parts.reduce((t, p) => t + p.length, 0);
  let t = c.start;
  return parts.map(p => { const d = (c.end - c.start) * p.length / total; const r = { start: t, end: t + d, text: p }; t += d; return r; });
}

// ---------- Kanca yazısı stilleri ----------
// ASS renkleri &HAABBGGRR (AA=00 opak). css: önizleme için aynı görünümün CSS karşılığı.
export const HOOK_PRESETS = {
  koyu: { label: 'Koyu kutu', box: true, text: '&H00FFFFFF', bg: '&H40000000', css: { color: '#fff', background: 'rgba(0,0,0,.75)' } },
  beyaz: { label: 'Beyaz kutu', box: true, text: '&H004B2913', bg: '&H00FFFFFF', css: { color: '#13294b', background: '#fff' } },
  sari: { label: 'Sarı kutu', box: true, text: '&H00111111', bg: '&H003CB0E8', css: { color: '#111', background: '#e8b03c' } },
  turkuaz: { label: 'Turkuaz kutu', box: true, text: '&H00FFFFFF', bg: '&H00888A12', css: { color: '#fff', background: '#128a88' } },
  kenar: { label: 'Kenarlı beyaz', box: false, text: '&H00FFFFFF', bg: '&H00000000', css: { color: '#fff' } },
  sariKenar: { label: 'Kenarlı sarı', box: false, text: '&H003FD2FF', bg: '&H00000000', css: { color: '#ffd23f' } },
};
export const HOOK_SIZES = { kucuk: 68, orta: 84, buyuk: 108 };

/** Kanca yazısının dikey konumu (1080x1920 üzerinde): ASS hizalaması + kenar boşluğu, önizleme için üstten oran */
export const SUB_SIZES = { kucuk: 50, orta: 60, buyuk: 74 };

/** Altyazının konumu: 'video' = videonun hemen altı, 'alt' = ekranın alt kısmı, 'orta' = ekranın ortası */
export function subPlacement(opts) {
  const blur = opts.mode !== 'crop';
  if (opts.subPos === 'orta') return { align: 5, margin: 0, anchor: 'center' };
  if (opts.subPos === 'alt') return { align: 2, margin: 330, anchor: 'bottom' };
  return { align: 2, margin: blur ? 470 : 520, anchor: 'bottom' };
}

export function hookPlacement(opts) {
  const blur = opts.mode !== 'crop';
  const sp = subPlacement(opts);
  const subMargin = sp.anchor === 'bottom' ? sp.margin : (blur ? 470 : 520);
  if (opts.hookPos === 'orta') return { align: 5, margin: 0, topPct: 50, anchor: 'center' };
  if (opts.hookPos === 'alt') {
    const m = opts.subStyle === 'yok' || sp.anchor !== 'bottom' ? subMargin : subMargin + 230;
    return { align: 2, margin: m, topPct: 100 - m / 19.2, anchor: 'bottom' };
  }
  const m = blur ? 380 : 260;
  return { align: 8, margin: m, topPct: m / 19.2, anchor: 'top' };
}

/**
 * opts: { mode: 'blur'|'crop', subStyle: 'cumle'|'parca'|'yok',
 *         subPreset, subSize, subPos: 'video'|'alt'|'orta',
 *         hookOn, hookPreset, hookPos: 'ust'|'orta'|'alt', hookSize, hookSecs (0 = video boyunca) }
 * Koordinatlar 1080x1920 üzerinden; çıktı boyutu farklıysa libass ölçekler.
 */
export function buildAss(clip, cues, opts) {
  const f = VIDEO_FONT.family;
  const sp = subPlacement(opts);
  const sPre = HOOK_PRESETS[opts.subPreset] || HOOK_PRESETS.kenar;
  const sSize = (SUB_SIZES[opts.subSize] || SUB_SIZES.orta) + (opts.subStyle === 'parca' ? 12 : 0);
  const subStyleLine = sPre.box
    ? `Style: Alt,${f},${sSize},${sPre.text},${sPre.text},${sPre.bg},${sPre.bg},0,0,0,0,100,100,0,0,3,${Math.round(sSize * 0.2)},0,${sp.align},70,70,${sp.margin},1`
    : `Style: Alt,${f},${sSize},${sPre.text},${sPre.text},&H00000000,&H64000000,0,0,0,0,100,100,0,0,1,${Math.max(4, Math.round(sSize * 0.085))},1,${sp.align},70,70,${sp.margin},1`;
  const hp = HOOK_PRESETS[opts.hookPreset] || HOOK_PRESETS.koyu;
  const hs = HOOK_SIZES[opts.hookSize] || HOOK_SIZES.orta;
  const pl = hookPlacement(opts);
  // Kutu: BorderStyle 3 (kutunun rengi kenar rengidir). Kenarlı: BorderStyle 1, kalın siyah kenar + gölge.
  const hookStyle = hp.box
    ? `Style: Kanca,${f},${hs},${hp.text},${hp.text},${hp.bg},${hp.bg},0,0,0,0,100,100,0,0,3,${Math.round(hs * 0.22)},0,${pl.align},60,60,${pl.margin},1`
    : `Style: Kanca,${f},${hs},${hp.text},${hp.text},&H00000000,&H80000000,0,0,0,0,100,100,0,0,1,${Math.round(hs * 0.09)},3,${pl.align},60,60,${pl.margin},1`;
  const head = `[Script Info]
ScriptType: v4.00+
PlayResX: 1080
PlayResY: 1920
WrapStyle: 0
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
${subStyleLine}
${hookStyle}

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;
  const ev = [];
  const total = clip.ranges.reduce((t, [a, b]) => t + b - a, 0);
  if (opts.hookOn !== false && clip.hook?.trim()) {
    const secs = Number(opts.hookSecs) > 0 ? Math.min(Number(opts.hookSecs), total) : total;
    ev.push(`Dialogue: 1,${assTime(0)},${assTime(secs)},Kanca,,0,0,0,,${assText(clip.hook.trim())}`);
  }
  if (opts.subStyle !== 'yok') {
    let list = cuesForRanges(cues, clip.ranges);
    if (opts.subStyle === 'parca') list = list.flatMap(c => chunkCue(c, 4));
    for (const c of list) ev.push(`Dialogue: 0,${assTime(c.start)},${assTime(c.end)},Alt,,0,0,0,,${assText(c.text)}`);
  }
  return head + ev.join('\n') + '\n';
}
