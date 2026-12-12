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

/**
 * opts: { mode: 'blur'|'crop', hookSeconds, subStyle: 'cumle'|'parca'|'yok', width, height }
 * Koordinatlar 1080x1920 üzerinden; çıktı boyutu farklıysa libass ölçekler.
 */
export function buildAss(clip, cues, opts) {
  const blur = opts.mode !== 'crop';
  const subMargin = blur ? 470 : 520, hookMargin = blur ? 380 : 260;
  const f = VIDEO_FONT.family;
  const head = `[Script Info]
ScriptType: v4.00+
PlayResX: 1080
PlayResY: 1920
WrapStyle: 0
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Alt,${f},${opts.subStyle === 'parca' ? 72 : 60},&H00FFFFFF,&H00FFFFFF,&H00000000,&H64000000,0,0,0,0,100,100,0,0,1,5,1,2,70,70,${subMargin},1
Style: Kanca,${f},84,&H00FFFFFF,&H00FFFFFF,&H00000000,&HB4000000,0,0,0,0,100,100,0,0,3,18,0,8,60,60,${hookMargin},1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;
  const ev = [];
  if (clip.hook?.trim() && opts.hookSeconds > 0)
    ev.push(`Dialogue: 1,${assTime(0)},${assTime(opts.hookSeconds)},Kanca,,0,0,0,,${assText(clip.hook.trim())}`);
  if (opts.subStyle !== 'yok') {
    let list = cuesForRanges(cues, clip.ranges);
    if (opts.subStyle === 'parca') list = list.flatMap(c => chunkCue(c, 4));
    for (const c of list) ev.push(`Dialogue: 0,${assTime(c.start)},${assTime(c.end)},Alt,,0,0,0,,${assText(c.text)}`);
  }
  return head + ev.join('\n') + '\n';
}
