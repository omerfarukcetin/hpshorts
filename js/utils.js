// Ortak yardımcılar. DOM her zaman textContent üzerinden üretilir; innerHTML kullanılmaz.

export const $ = (sel, root = document) => root.querySelector(sel);

export function el(tag, attrs = {}, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'text') e.textContent = v;
    else if (k === 'dataset') Object.assign(e.dataset, v);
    else if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2), v);
    else if (k === 'value') e.value = v;
    else if (['checked', 'disabled', 'hidden', 'selected', 'required', 'multiple'].includes(k)) e[k] = !!v;
    else e.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of children.flat(Infinity)) {
    if (c === undefined || c === null || c === false) continue;
    e.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return e;
}

export function button(label, { variant = '', small = false, onClick, type = 'button', disabled = false, title } = {}) {
  return el('button', {
    type, class: ['btn', variant && `btn-${variant}`, small && 'btn-sm'].filter(Boolean).join(' '),
    onclick: onClick, disabled, title,
  }, el('span', {}, label));
}

let toastTimer;
export function toast(msg, ms = 3200) {
  const t = $('#toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, ms);
}

/** Saniye → "m:ss" ya da "s:mm:ss" */
export function fmtTime(sec, withTenths = false) {
  sec = Math.max(0, Number(sec) || 0);
  const h = Math.floor(sec / 3600), m = Math.floor(sec % 3600 / 60);
  const s = withTenths ? (sec % 60).toFixed(1).padStart(4, '0') : String(Math.floor(sec % 60)).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

/** "17:22", "1:02:03", "17:22.5" → saniye; geçersizse NaN */
export function parseTime(t) {
  const s = String(t ?? '').trim().replace(',', '.');
  if (!/^\d+(:\d{1,2}){0,2}(\.\d+)?$/.test(s)) return NaN;
  return s.split(':').reduce((acc, p) => acc * 60 + Number(p), 0);
}

/** "8:02-8:34, 9:05-9:39" → [[482,514],[545,579]]; hata varsa Error fırlatır */
export function parseRanges(text) {
  const parts = String(text || '').split(/[,;\n]+/).map(s => s.trim()).filter(Boolean);
  if (!parts.length) throw new Error('En az bir aralık girin. Örnek: 17:22-18:30');
  return parts.map(p => {
    const m = p.match(/^(.+?)\s*[-–—]\s*(.+)$/);
    if (!m) throw new Error(`“${p}” anlaşılamadı. Örnek: 17:22-18:30`);
    const a = parseTime(m[1]), b = parseTime(m[2]);
    if (Number.isNaN(a) || Number.isNaN(b)) throw new Error(`“${p}” içindeki saat geçersiz.`);
    if (b <= a) throw new Error(`“${p}”: bitiş başlangıçtan sonra olmalı.`);
    return [a, b];
  });
}
export const rangesText = ranges => (ranges || []).map(([a, b]) => `${fmtTime(a)}-${fmtTime(b)}`).join(', ');
export const rangesDuration = ranges => (ranges || []).reduce((t, [a, b]) => t + (b - a), 0);

export function formatDate(d) {
  if (!d) return '';
  const dt = typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) ? new Date(d + 'T12:00:00') : new Date(d);
  return dt.toLocaleDateString('tr-TR', { day: 'numeric', month: 'short', weekday: 'short' });
}

/** Dosya adı için sade metin: "Müminin En Büyük Kaybı" → "mumin-en-buyuk-kaybi" */
export function slugify(s) {
  const map = { ç: 'c', ğ: 'g', ı: 'i', i: 'i', ö: 'o', ş: 's', ü: 'u', â: 'a', î: 'i', û: 'u' };
  return String(s || '').toLocaleLowerCase('tr-TR').replace(/[çğıiöşüâîû]/g, c => map[c] || c)
    .normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50) || 'shorts';
}

export async function copyText(text, label = 'Kopyalandı') {
  try { await navigator.clipboard.writeText(text); toast(label); }
  catch { toast('Kopyalanamadı; metni elle seçip kopyalayın.'); }
}

export function downloadBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = el('a', { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

/** Modal diyalog. content: düğüm; döndürdüğü nesne ile kapatılır. */
export function openDialog(content, { wide = false, onClose } = {}) {
  const dlg = el('dialog', { class: 'dialog' + (wide ? ' dialog-wide' : '') }, content);
  dlg.addEventListener('close', () => { dlg.remove(); onClose?.(); });
  document.body.append(dlg);
  dlg.showModal();
  return dlg;
}

export function confirmDialog(message, { ok = 'Evet', danger = false } = {}) {
  return new Promise(resolve => {
    let r = false;
    const dlg = openDialog(el('div', { class: 'form' },
      el('p', {}, message),
      el('div', { class: 'row-actions end' },
        button('Vazgeç', { onClick: () => dlg.close() }),
        button(ok, { variant: danger ? 'danger' : 'primary', onClick: () => { r = true; dlg.close(); } }))),
    { onClose: () => resolve(r) });
  });
}

export const field = (label, input, hint) => el('label', { class: 'field' },
  el('span', { class: 'field-label' }, label), input, hint ? el('span', { class: 'field-hint' }, hint) : null);
