// Shorts Atölyesi — ekranlar ve yönlendirme
import { CONFIG, STATUSES, STATUS_LABEL } from './config.js';
import * as db from './db.js';
import * as video from './video.js';
import { suggestClips } from './gemini.js';
import * as cover from './cover.js';
import { parseSubs, readSubFile, cuesForRanges, HOOK_PRESETS, HOOK_SIZES, SUB_SIZES, hookPlacement, subPlacement } from './subs.js';
import {
  $, el, button, toast, fmtTime, parseRanges, rangesText, rangesDuration, formatDate, slugify,
  copyText, downloadBlob, openDialog, confirmDialog, field,
} from './utils.js';

const view = () => $('#view');
const cache = { settings: null, team: [], episodes: [], cuesById: new Map() };
const videoFiles = new Map();          // bölüm id → File (yalnızca bu oturumda, bu bilgisayarda)
let busyRender = false;

// ---------- Yerel video ayarları (kişiye özel) ----------
const VOPT_KEY = 'hpshorts-video';
const VOPT_DEFAULT = { mode: 'blur', quality: 'hizli', subStyle: 'cumle', subPreset: 'kenar', subSize: 'orta', subPos: 'video', hookOn: true, hookPreset: 'koyu', hookPos: 'ust', hookSize: 'orta', hookSecs: 3 };
function vopts() { try { return { ...VOPT_DEFAULT, ...JSON.parse(localStorage.getItem(VOPT_KEY) || '{}') }; } catch { return { ...VOPT_DEFAULT }; } }
function setVopts(p) { try { localStorage.setItem(VOPT_KEY, JSON.stringify({ ...vopts(), ...p })); } catch { /* */ } }

const memberName = email => { const m = cache.team.find(t => t.email === email); return m ? (m.name || m.email.split('@')[0]) : (email ? email.split('@')[0] : ''); };
const statusChip = s => el('span', { class: `chip st-${s}` }, STATUS_LABEL[s] || s);
const fail = e => { console.error(e); toast(db.errMsg(e), 5000); };

function cuesOf(ep) {
  if (!ep?.srt) return [];
  if (!cache.cuesById.has(ep.id) || cache.cuesById.get(ep.id).src !== ep.srt) cache.cuesById.set(ep.id, { src: ep.srt, cues: parseSubs(ep.srt) });
  return cache.cuesById.get(ep.id).cues;
}

// ---------- Yönlendirme ----------
const routes = [
  [/^#\/?$/, renderBoard],
  [/^#\/bolumler$/, renderEpisodes],
  [/^#\/bolum\/([\w-]+)$/, renderEpisode],
  [/^#\/ayarlar$/, renderSettings],
];

async function route() {
  if (!db.user) return renderAuth();
  if (!db.member) return renderNotMember();
  $('#top').hidden = false;
  $('#top-user').textContent = `${memberName(db.user.email) || db.user.email}${db.isAdmin() ? ' · yönetici' : ''}`;
  const h = location.hash || '#/';
  for (const a of document.querySelectorAll('#nav a')) {
    const target = a.getAttribute('href');
    const cur = target === '#/' ? (h === '#/' || h === '') : h.startsWith(target) || (target === '#/bolumler' && h.startsWith('#/bolum/'));
    if (cur) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  }
  for (const [re, fn] of routes) {
    const m = h.match(re);
    if (m) { try { await fn(...m.slice(1)); } catch (e) { fail(e); view().replaceChildren(el('p', { class: 'form-error' }, db.errMsg(e))); } return; }
  }
  location.hash = '#/';
}

async function loadShared() {
  [cache.settings, cache.team] = await Promise.all([db.getSettings(), db.listTeam()]);
}

// ---------- Giriş ----------
function renderAuth() {
  $('#top').hidden = true;
  const email = el('input', { type: 'email', autocomplete: 'email', placeholder: 'ornek@eposta.com' });
  const pass = el('input', { type: 'password', autocomplete: 'current-password', placeholder: 'En az 6 karakter' });
  const msg = el('p', { class: 'form-error', hidden: true });
  const say = (t, okMsg = false) => { msg.textContent = t; msg.hidden = !t; msg.classList.toggle('form-ok', okMsg); };
  const valid = needPass => {
    if (!/^\S+@\S+\.\S+$/.test(email.value.trim())) { say('Geçerli bir e-posta adresi gir.'); return false; }
    if (needPass && pass.value.length < 6) { say('Şifre en az 6 karakter olmalı.'); return false; }
    return true;
  };
  const run = async (btn, fn) => { btn.disabled = true; say(''); try { await fn(); } catch (e) { say(db.errMsg(e)); } finally { btn.disabled = false; } };
  const inBtn = button('Giriş yap', { variant: 'primary', type: 'submit' });
  const upBtn = button('Hesap oluştur', {
    onClick: () => valid(true) && run(upBtn, async () => {
      const r = await db.signUp(email.value.trim(), pass.value);
      if (r === 'signed-in') { await afterLogin(); } else say('Onay e-postası gönderildi. Bağlantıya tıklayıp sonra giriş yap.', true);
    }),
  });
  const form = el('form', { class: 'card form auth', novalidate: true },
    el('div', { class: 'brand' }, el('span', { class: 'brand-mark' }, '▶'), 'Shorts Atölyesi'),
    el('h2', {}, 'Giriş yap'),
    el('p', { class: 'muted small' }, 'Emanet, Sefer ve Bir İki Satır’da kullandığın hesapla girebilirsin. Ekip üyeleri yöneticinin eklediği e-posta adresiyle hesap oluşturur.'),
    field('E-posta', email), field('Şifre', pass), msg,
    el('div', { class: 'row-actions' }, inBtn, upBtn, el('span', { class: 'spacer' }),
      button('Şifremi unuttum', { variant: 'ghost', small: true, onClick: () => valid(false) && run(inBtn, async () => { await db.resetPassword(email.value.trim()); say('Şifre yenileme bağlantısı gönderildi.', true); }) })));
  form.onsubmit = e => { e.preventDefault(); if (valid(true)) run(inBtn, async () => { await db.signIn(email.value.trim(), pass.value); await afterLogin(); }); };
  view().replaceChildren(form);
  email.focus();
}

async function afterLogin() {
  if (db.member) await loadShared();
  route();
}

function renderNotMember() {
  $('#top').hidden = true;
  view().replaceChildren(el('div', { class: 'card auth stack' },
    el('h2', {}, 'Ekipte değilsin'),
    el('p', {}, `${db.user.email} adresi Shorts Atölyesi ekibinde kayıtlı değil.`),
    el('p', { class: 'muted' }, 'Yöneticiden bu adresi Ayarlar → Ekip bölümünden eklemesini iste, sonra sayfayı yenile.'),
    el('div', { class: 'row-actions' },
      button('Yenile', { variant: 'primary', onClick: async () => { await db.loadSession(); if (db.member) await loadShared(); route(); } }),
      button('Çıkış yap', { onClick: async () => { await db.signOut(); route(); } }))));
}

// ---------- Pano ----------
const BOARD_KEY = 'hpshorts-board';
async function renderBoard() {
  let pref; try { pref = JSON.parse(localStorage.getItem(BOARD_KEY) || '{}'); } catch { pref = {}; }
  const [episodes, clips] = await Promise.all([db.listEpisodes(), db.listClips()]);
  cache.episodes = episodes;
  const epTitle = id => episodes.find(e => e.id === id)?.title || '';

  const epSel = el('select', { 'aria-label': 'Bölüm' }, el('option', { value: '' }, 'Bütün bölümler'),
    episodes.map(e => el('option', { value: e.id, selected: pref.ep === e.id }, e.title)));
  const mineBtn = el('button', { type: 'button', 'aria-pressed': String(!!pref.mine) }, 'Bana atananlar');
  const allBtn = el('button', { type: 'button', 'aria-pressed': String(!pref.mine) }, 'Herkes');
  const board = el('div', { class: 'board' });

  const draw = () => {
    const ep = epSel.value, mine = mineBtn.getAttribute('aria-pressed') === 'true';
    try { localStorage.setItem(BOARD_KEY, JSON.stringify({ ep, mine })); } catch { /* */ }
    const list = clips.filter(c => (!ep || c.episode_id === ep) && (!mine || c.assignee === db.user.email.toLowerCase()));
    board.replaceChildren(...STATUSES.map((s, si) => {
      const items = list.filter(c => c.status === s.id)
        .sort((a, b) => (a.publish_date || '9999').localeCompare(b.publish_date || '9999') || a.sort - b.sort);
      return el('section', { class: 'col', 'aria-label': s.label },
        el('div', { class: 'col-head' }, statusChip(s.id), el('span', { class: 'col-count' }, items.length)),
        el('div', { class: 'col-list' }, items.length ? items.map(c => clipCard(c, si)) : el('p', { class: 'empty' }, s.hint)));
    }));
  };
  const clipCard = (c, si) => el('div', { class: 'clip-card', role: 'button', tabindex: 0,
    onclick: e => { if (!e.target.closest('.clip-move')) openClipDialog(c, { onSaved: () => renderBoard() }); },
    onkeydown: e => { if (e.key === 'Enter') openClipDialog(c, { onSaved: () => renderBoard() }); } },
  el('div', { class: 'clip-title' }, c.title || '(başlıksız)'),
  el('div', { class: 'clip-meta' },
    el('span', {}, epTitle(c.episode_id)), el('span', {}, `${Math.round(rangesDuration(c.ranges))} sn`),
    c.assignee ? el('span', {}, '👤 ' + memberName(c.assignee)) : null,
    c.publish_date ? el('span', {}, '📅 ' + formatDate(c.publish_date)) : null),
  el('div', { class: 'clip-move' },
    si > 0 ? button('◀', { small: true, variant: 'ghost', title: `${STATUSES[si - 1].label} durumuna al`, onClick: () => move(c, STATUSES[si - 1].id) }) : null,
    si < STATUSES.length - 1 ? button(`${STATUSES[si + 1].label} ▶`, { small: true, title: `${STATUSES[si + 1].label} durumuna al`, onClick: () => move(c, STATUSES[si + 1].id) }) : null));

  const move = async (c, status) => {
    try { Object.assign(c, await db.updateClip(c.id, { status })); draw(); toast(`“${c.title}” → ${STATUS_LABEL[status]}`); } catch (e) { fail(e); }
  };
  epSel.onchange = draw;
  mineBtn.onclick = () => { mineBtn.setAttribute('aria-pressed', 'true'); allBtn.setAttribute('aria-pressed', 'false'); draw(); };
  allBtn.onclick = () => { allBtn.setAttribute('aria-pressed', 'true'); mineBtn.setAttribute('aria-pressed', 'false'); draw(); };

  view().replaceChildren(
    el('div', { class: 'page-head' },
      el('div', {}, el('h1', {}, 'Pano'), el('p', { class: 'muted' }, 'Bütün Shorts’ların durumu. Karta tıklayınca ayrıntısı açılır; videoyu bölüm sayfasından üretirsin.')),
      el('div', { class: 'row' }, epSel, el('div', { class: 'seg' }, allBtn, mineBtn))),
    episodes.length ? board : el('div', { class: 'card stack' },
      el('h2', {}, 'Henüz bölüm yok'),
      el('p', { class: 'muted' }, 'Bir sohbet bölümü ekle, altyazısını yükle; Gemini’den Shorts önerisi al ya da kendin kesit ekle.'),
      el('div', {}, button('Bölüm ekle', { variant: 'primary', onClick: () => openEpisodeDialog() }))));
  if (episodes.length) draw();
}

// ---------- Bölümler ----------
async function renderEpisodes() {
  const [episodes, clips] = await Promise.all([db.listEpisodes(), db.listClips()]);
  cache.episodes = episodes;
  const counts = id => STATUSES.map(s => [s, clips.filter(c => c.episode_id === id && c.status === s.id).length]).filter(([, n]) => n);
  view().replaceChildren(
    el('div', { class: 'page-head' },
      el('div', {}, el('h1', {}, 'Bölümler'), el('p', { class: 'muted' }, 'Shorts çıkarılan uzun sohbetler.')),
      button('Bölüm ekle', { variant: 'primary', onClick: () => openEpisodeDialog() })),
    episodes.length ? el('div', { class: 'ep-list' }, episodes.map(e => el('a', { class: 'card ep-card', href: `#/bolum/${e.id}` },
      el('h3', {}, e.title),
      el('div', { class: 'muted small' }, `${e.duration ? fmtTime(e.duration) + ' · ' : ''}${formatDate(e.created_at)} · ${memberName(e.created_by)}`),
      el('div', { class: 'ep-counts' }, counts(e.id).length ? counts(e.id).map(([s, n]) => el('span', { class: `chip st-${s.id}` }, `${s.label} ${n}`)) : el('span', { class: 'muted small' }, 'Henüz kesit yok')))))
      : el('p', { class: 'empty card' }, 'Henüz bölüm yok.'));
}

function openEpisodeDialog(ep) {
  const title = el('input', { type: 'text', value: ep?.title || '', placeholder: 'Kalpleri Bağlayan Bağ Muhabbettir! | Damlalar 206' });
  const url = el('input', { type: 'url', value: ep?.youtube_url || '', placeholder: 'https://www.youtube.com/watch?v=…' });
  const file = el('input', { type: 'file', accept: '.srt,.vtt,.sbv,.txt' });
  const info = el('p', { class: 'field-hint' }, ep?.srt ? `Mevcut altyazı: ${cuesOf(ep).length} satır. Değiştirmek için yeni dosya seç.` : 'YouTube Studio → Altyazılar → ⋮ → İndir (.srt, .vtt ya da .sbv).');
  const msg = el('p', { class: 'form-error', hidden: true });
  let srt = null, duration = 0;
  file.onchange = async () => {
    msg.hidden = true; srt = null;
    const f = file.files[0]; if (!f) return;
    const text = await readSubFile(f);
    const cues = parseSubs(text);
    if (!cues.length) { msg.textContent = 'Bu dosyada zamanlı altyazı satırı bulunamadı. SRT, VTT ya da SBV dosyası seç.'; msg.hidden = false; return; }
    srt = text; duration = cues.at(-1).end;
    info.textContent = `✓ ${cues.length} satır okundu (${fmtTime(cues[0].start)} – ${fmtTime(duration)}).`;
    if (!title.value.trim()) title.value = f.name.replace(/\.[^.]+$/, '');
  };
  const save = button(ep ? 'Kaydet' : 'Bölümü ekle', { variant: 'primary', type: 'submit' });
  const form = el('form', { class: 'form' },
    el('h2', {}, ep ? 'Bölümü düzenle' : 'Yeni bölüm'),
    field('Başlık', title), field('YouTube linki', url, 'Shorts açıklamasına “Sohbetin tamamı” linki olarak eklenir.'),
    field('Altyazı dosyası', file), info, msg,
    el('div', { class: 'row-actions end' }, button('Vazgeç', { onClick: () => dlg.close() }), save));
  form.onsubmit = async e => {
    e.preventDefault();
    if (!title.value.trim()) { msg.textContent = 'Başlık gir.'; msg.hidden = false; return; }
    if (!ep && !srt) { msg.textContent = 'Altyazı dosyasını seç. Gemini önerisi ve gömülü altyazı bundan çıkar.'; msg.hidden = false; return; }
    save.disabled = true;
    try {
      const patch = { title: title.value.trim(), youtube_url: url.value.trim() };
      if (srt) Object.assign(patch, { srt, duration });
      if (ep) { await db.updateEpisode(ep.id, patch); dlg.close(); route(); }
      else { const row = await db.createEpisode(patch); dlg.close(); location.hash = `#/bolum/${row.id}`; }
    } catch (err) { msg.textContent = db.errMsg(err); msg.hidden = false; save.disabled = false; }
  };
  const dlg = openDialog(form);
  title.focus();
}

// ---------- Bölüm sayfası ----------
async function renderEpisode(id) {
  const [ep, clips] = await Promise.all([db.getEpisode(id), db.listClips(id)]);
  if (!ep) { view().replaceChildren(el('p', { class: 'empty' }, 'Bölüm bulunamadı.')); return; }
  const cues = cuesOf(ep);
  const rerender = () => renderEpisode(id);

  // --- Video kaynağı ---
  const srcInfo = el('div', { class: 'muted small' });
  const srcInput = el('input', { type: 'file', accept: 'video/*,.mp4,.mov,.mkv,.webm' });
  const showSrc = async () => {
    const f = videoFiles.get(id);
    srcInfo.replaceChildren();
    if (!f) { srcInfo.append('Video üretmek için bu bölümün uzun videosunu bilgisayarından seç. Dosya sunucuya yüklenmez, sadece bu tarayıcıda işlenir.'); return; }
    const d = await video.probeDuration(f);
    const need = Math.max(0, ...clips.flatMap(c => c.ranges.map(r => r[1])));
    srcInfo.append(`✓ ${f.name} · ${(f.size / 1048576).toFixed(0)} MB · ${d ? fmtTime(d) : 'süre okunamadı'}`);
    if (d && ep.duration && Math.abs(d - ep.duration) > 90) srcInfo.append(el('div', { class: 'warn' }, `Dikkat: videonun süresi (${fmtTime(d)}) altyazının bittiği zamandan (${fmtTime(ep.duration)}) çok farklı. Yanlış video seçilmiş olabilir.`));
    else if (d && need > d + 1) srcInfo.append(el('div', { class: 'warn' }, `Bazı kesitler videonun sonundan (${fmtTime(d)}) sonra bitiyor.`));
  };
  srcInput.onchange = () => { if (srcInput.files[0]) { videoFiles.set(id, srcInput.files[0]); showSrc(); } };

  // --- Video ayarları ---
  const o = vopts();
  const seg = (key, items) => {
    const wrap = el('div', { class: 'seg seg-wrap', role: 'group' });
    for (const [val, label] of items) {
      const b = el('button', { type: 'button', 'aria-pressed': String(o[key] === val), onclick: () => {
        setVopts({ [key]: val }); o[key] = val;
        wrap.querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
        drawPreview();
      } }, label);
      wrap.append(b);
    }
    return wrap;
  };
  const opt = (label, control) => el('div', { class: 'opt-row' }, el('span', { class: 'field-label' }, label), control);

  // Önizleme: 9:16 telefon ekranı, ölçek 1080 px → 162 px
  const pv = { phone: el('div', { class: 'pv-phone', 'aria-hidden': 'true' }), band: el('div', { class: 'pv-band' }), hook: el('div', { class: 'pv-hook' }), sub: el('div', { class: 'pv-sub' }) };
  pv.phone.append(pv.band, pv.hook, pv.sub);
  const sampleHook = sorted => (sorted.find(c => c.hook?.trim())?.hook || 'Kanca yazısı\nburada görünür');
  const drawPreview = () => {
    const S = 162 / 1080;
    pv.phone.classList.toggle('crop', o.mode === 'crop');
    pv.band.hidden = false;
    const hp = HOOK_PRESETS[o.hookPreset] || HOOK_PRESETS.koyu;
    const pl = hookPlacement(o);
    const h = pv.hook;
    h.hidden = !o.hookOn;
    h.textContent = sampleHook(clips);
    h.style.fontSize = `${(HOOK_SIZES[o.hookSize] || 84) * S}px`;
    h.style.color = hp.css.color;
    h.style.background = hp.css.background || 'transparent';
    h.classList.toggle('outlined', !hp.box);
    h.style.top = h.style.bottom = ''; h.style.transform = '';
    if (pl.anchor === 'top') h.style.top = `${pl.margin * S}px`;
    else if (pl.anchor === 'bottom') h.style.bottom = `${pl.margin * S}px`;
    else { h.style.top = '50%'; h.style.transform = 'translate(-50%, -50%)'; }
    const sub = pv.sub;
    sub.hidden = o.subStyle === 'yok';
    sub.textContent = o.subStyle === 'parca' ? 'Müminin en büyük' : 'Müminin en büyük kaybı sevaptan mahrum kalmasıdır.';
    const sp = HOOK_PRESETS[o.subPreset] || HOOK_PRESETS.kenar;
    const spl = subPlacement(o);
    sub.style.fontSize = `${((SUB_SIZES[o.subSize] || 60) + (o.subStyle === 'parca' ? 12 : 0)) * S}px`;
    sub.style.color = sp.css.color;
    sub.style.background = sp.css.background || 'transparent';
    sub.classList.toggle('outlined', !sp.box);
    sub.style.top = sub.style.bottom = ''; sub.style.transform = '';
    if (spl.anchor === 'bottom') sub.style.bottom = `${spl.margin * S}px`;
    else { sub.style.top = '50%'; sub.style.transform = 'translate(-50%, -50%)'; }
  };

  const hookControls = el('div', { class: 'stack tight' },
    opt('Stil', seg('hookPreset', Object.entries(HOOK_PRESETS).map(([k, v]) => [k, v.label]))),
    opt('Konum', seg('hookPos', [['ust', 'Üstte'], ['orta', 'Ortada'], ['alt', 'Altta']])),
    opt('Boyut', seg('hookSize', [['kucuk', 'Küçük'], ['orta', 'Orta'], ['buyuk', 'Büyük']])),
    opt('Süre', seg('hookSecs', [[2, '2 sn'], [3, '3 sn'], [5, '5 sn'], [0, 'Video boyunca']])));
  const hookToggle = seg('hookOn', [[true, 'Göster'], [false, 'Gösterme']]);
  hookToggle.addEventListener('click', () => { hookControls.hidden = !o.hookOn; });
  const subToggle = seg('subStyle', [['cumle', 'Cümle'], ['parca', '3-4 kelime'], ['yok', 'Yok']]);
  const subControls = el('div', { class: 'stack tight' },
    opt('Stil', seg('subPreset', Object.entries(HOOK_PRESETS).map(([k, v]) => [k, v.label]))),
    opt('Konum', seg('subPos', [['video', 'Videonun altı'], ['alt', 'Ekranın altı'], ['orta', 'Ortada']])),
    opt('Boyut', seg('subSize', [['kucuk', 'Küçük'], ['orta', 'Orta'], ['buyuk', 'Büyük']])));
  subToggle.addEventListener('click', () => { subControls.hidden = o.subStyle === 'yok'; });
  subControls.hidden = o.subStyle === 'yok';
  hookControls.hidden = !o.hookOn;

  const settingsCard = el('div', { class: 'card stack' },
    el('h2', {}, 'Video'),
    el('div', { class: 'source-box' }, srcInput, srcInfo),
    el('div', { class: 'pv-wrap' },
      el('div', { class: 'stack tight pv-opts' },
        opt('Düzen', seg('mode', [['blur', 'Bulanık arka plan'], ['crop', 'Tam ekran kırp']])),
        opt('Kalite', seg('quality', [['hizli', video.QUALITY.hizli.label], ['yuksek', video.QUALITY.yuksek.label]])),
        el('h3', { class: 'pv-sec' }, 'Altyazı'),
        opt('Altyazı', subToggle),
        subControls,
        el('h3', { class: 'pv-sec' }, 'Kanca yazısı'),
        opt('Kanca', hookToggle),
        hookControls),
      el('div', { class: 'pv-side' }, pv.phone, el('span', { class: 'muted small' }, 'Önizleme'))),
    el('p', { class: 'muted small' }, 'Bu ayarlar senin tarayıcında saklanır ve bütün kesitlere uygulanır. Bir kesitte kanca istemiyorsan o kesitin kanca yazısını boş bırak. Hızlı mod 1080p’ye göre yaklaşık 2 kat hızlıdır; Shorts için 720p yeterlidir.'));
  drawPreview();

  // --- Kesitler ---
  const sorted = clips.slice().sort((a, b) => a.sort - b.sort || a.created_at.localeCompare(b.created_at));
  const clipRows = sorted.map((c, i) => el('div', { class: 'clip-row' },
    el('div', { class: 'clip-no' }, String(i + 1)),
    el('div', { class: 'stack tight' },
      el('div', { class: 'row' }, el('strong', {}, c.title || '(başlıksız)'), statusChip(c.status), c.source === 'gemini' ? el('span', { class: 'chip chip-gemini' }, 'Gemini') : null),
      c.hook ? el('div', {}, el('span', { class: 'clip-hook' }, c.hook)) : null,
      el('div', { class: 'clip-meta' }, el('span', {}, rangesText(c.ranges)), el('span', {}, `${Math.round(rangesDuration(c.ranges))} sn`),
        c.assignee ? el('span', {}, '👤 ' + memberName(c.assignee)) : null, c.publish_date ? el('span', {}, '📅 ' + formatDate(c.publish_date)) : null),
      c.reason ? el('div', { class: 'clip-reason' }, c.reason) : null),
    el('div', { class: 'clip-actions' },
      c.status === 'oneri' ? button('Onayla', { small: true, variant: 'accent', onClick: async () => { try { await db.updateClip(c.id, { status: 'onay' }); rerender(); } catch (e) { fail(e); } } }) : null,
      button('Düzenle', { small: true, onClick: () => openClipDialog(c, { ep, cues, onSaved: rerender }) }),
      button('Video üret', { small: true, variant: 'primary', onClick: () => renderClips([c], ep, cues, sorted, rerender) }),
      button('Kapak', { small: true, onClick: () => openCoverDialog(c, ep, sorted, rerender) }),
      button('Yayın bilgisi', { small: true, onClick: () => openPublishDialog(c, ep, rerender) }))));

  const approved = sorted.filter(c => c.status === 'onay');
  const clipsCard = el('div', { class: 'card stack' },
    el('div', { class: 'row' }, el('h2', { class: 'm0' }, `Kesitler (${sorted.length})`), el('span', { class: 'spacer' }),
      button('✨ Gemini ile öner', { variant: 'accent', onClick: () => openSuggestDialog(ep, cues, sorted, rerender) }),
      button('Kesit ekle', { onClick: () => openClipDialog(null, { ep, cues, onSaved: rerender, nextSort: sorted.length }) }),
      approved.length ? button(`Onaylananları üret (${approved.length})`, { variant: 'primary', onClick: () => renderClips(approved, ep, cues, sorted, rerender) }) : null),
    sorted.length ? el('div', { class: 'clips' }, clipRows)
      : el('p', { class: 'empty' }, 'Henüz kesit yok. “Gemini ile öner” transkripti okuyup başlık ve kancasıyla öneriler getirir.'));

  // --- Transkript ---
  const q = el('input', { type: 'text', placeholder: 'Transkriptte ara…', 'aria-label': 'Transkriptte ara' });
  const tlist = el('div', { class: 'transcript' });
  const inClip = t => sorted.some(c => c.ranges.some(([a, b]) => t >= a && t < b));
  const drawT = () => {
    const s = q.value.trim().toLocaleLowerCase('tr-TR');
    tlist.replaceChildren(...cues.filter(c => !s || c.text.toLocaleLowerCase('tr-TR').includes(s)).slice(0, 800)
      .map(c => el('div', { class: 'cue' + (inClip(c.start) ? ' in-clip' : '') }, el('span', { class: 'cue-t' }, fmtTime(c.start)), el('span', {}, c.text))));
  };
  q.oninput = drawT; drawT();

  view().replaceChildren(
    el('div', { class: 'page-head' },
      el('div', {},
        el('a', { href: '#/bolumler', class: 'small' }, '← Bölümler'),
        el('h1', {}, ep.title),
        el('p', { class: 'muted small' }, `${cues.length} altyazı satırı · ${fmtTime(ep.duration)}`, ep.youtube_url ? [' · ', el('a', { href: ep.youtube_url, target: '_blank', rel: 'noopener' }, 'YouTube’da aç')] : null)),
      el('div', { class: 'row' },
        button('Düzenle', { small: true, onClick: () => openEpisodeDialog(ep) }),
        button('Sil', { small: true, variant: 'ghost', onClick: async () => {
          if (await confirmDialog(`“${ep.title}” bölümü ve ${sorted.length} kesiti silinsin mi? Geri alınamaz.`, { ok: 'Sil', danger: true })) {
            try { await db.deleteEpisode(ep.id); location.hash = '#/bolumler'; } catch (e) { fail(e); }
          }
        } }))),
    el('div', { class: 'grid-2' },
      el('div', { class: 'stack' }, clipsCard),
      el('div', { class: 'stack' }, settingsCard, el('div', { class: 'card stack' }, el('h2', {}, 'Transkript'), q, tlist,
        el('p', { class: 'muted small' }, 'Mavi satırlar bir kesitin içinde.')))));
  showSrc();
}

// ---------- Kesit düzenleme ----------
async function openClipDialog(clip, { ep, cues, onSaved, nextSort = 0 } = {}) {
  if (!ep) ep = await db.getEpisode(clip.episode_id);
  if (!cues) cues = cuesOf(ep);
  const isNew = !clip;
  const title = el('input', { type: 'text', value: clip?.title || '', placeholder: 'Müminin En Büyük Kaybı Nedir?' });
  const hook = el('textarea', { rows: 2, placeholder: 'En büyük kayıp\npara değil…' }); hook.value = clip?.hook || '';
  const ranges = el('input', { type: 'text', value: clip ? rangesText(clip.ranges) : '', placeholder: '17:22-18:30  ya da  8:02-8:34, 9:05-9:39' });
  const tags = el('input', { type: 'text', value: clip?.hashtags || '', placeholder: '#zaman #gaflet' });
  const status = el('select', {}, [...STATUSES, { id: 'iptal', label: 'İptal (panodan kaldır)' }].map(s => el('option', { value: s.id, selected: (clip?.status || 'onay') === s.id }, s.label)));
  const assignee = el('select', {}, el('option', { value: '' }, '— kimse —'), cache.team.map(t => el('option', { value: t.email, selected: clip?.assignee === t.email }, t.name || t.email)));
  const pdate = el('input', { type: 'date', value: clip?.publish_date || '' });
  const notes = el('textarea', { rows: 2 }); notes.value = clip?.notes || '';
  const said = el('div', { class: 'said' });
  const dur = el('span', { class: 'field-hint' });
  const msg = el('p', { class: 'form-error', hidden: true });

  const updateSaid = () => {
    try {
      const r = parseRanges(ranges.value);
      const d = rangesDuration(r);
      dur.textContent = `Toplam ${Math.round(d)} sn${d > 75 ? ' — Shorts için uzun, 60 sn altı daha iyi tutar' : ''}`;
      said.textContent = cuesForRanges(cues, r).map(c => c.text).join(' ') || '(Bu aralıkta altyazı yok)';
    } catch (e) { dur.textContent = ranges.value.trim() ? e.message : ''; said.textContent = ''; }
  };
  ranges.oninput = updateSaid; updateSaid();

  // Transkriptten seçim: ilk tıklama başlangıç, ikinci tıklama bitiş → aralık eklenir
  let pending = null;
  const pickHint = el('p', { class: 'field-hint' }, 'Transkriptte bir satıra tıkla (başlangıç), sonra bitiş satırına tıkla: aralık eklenir.');
  const pickList = el('div', { class: 'transcript short' });
  const tq = el('input', { type: 'text', placeholder: 'Transkriptte ara…' });
  const drawPick = () => {
    const s = tq.value.trim().toLocaleLowerCase('tr-TR');
    let cur = []; try { cur = parseRanges(ranges.value); } catch { /* */ }
    pickList.replaceChildren(...cues.filter(c => !s || c.text.toLocaleLowerCase('tr-TR').includes(s)).slice(0, 800).map(c => {
      const inside = cur.some(([a, b]) => c.start >= a && c.start < b);
      return el('button', { type: 'button', class: 'cue' + (inside ? ' in-clip' : '') + (pending === c ? ' pending' : ''), onclick: () => {
        if (!pending) { pending = c; pickHint.textContent = `Başlangıç ${fmtTime(c.start)} — şimdi bitiş satırına tıkla.`; }
        else {
          const a = Math.min(pending.start, c.start), b = Math.max(pending.end, c.end);
          ranges.value = [ranges.value.trim(), `${fmtTime(a, true).replace(/\.0$/, '')}-${fmtTime(b, true).replace(/\.0$/, '')}`].filter(Boolean).join(', ');
          pending = null; pickHint.textContent = 'Aralık eklendi. Yeni bir aralık için yine başlangıç ve bitiş satırına tıkla.';
          updateSaid();
        }
        drawPick();
      } }, el('span', { class: 'cue-t' }, fmtTime(c.start)), el('span', {}, c.text));
    }));
    if (pending) pickList.querySelector('.pending')?.scrollIntoView({ block: 'nearest' });
  };
  tq.oninput = drawPick;
  ranges.addEventListener('input', drawPick);
  drawPick();
  // İlk açılışta kesitin başına kaydır
  setTimeout(() => pickList.querySelector('.in-clip')?.scrollIntoView({ block: 'center' }), 50);

  const save = button(isNew ? 'Kesiti ekle' : 'Kaydet', { variant: 'primary', type: 'submit' });
  const form = el('form', { class: 'form' },
    el('h2', {}, isNew ? 'Yeni kesit' : 'Kesiti düzenle'),
    clip?.reason ? el('p', { class: 'muted small' }, '✨ ' + clip.reason) : null,
    el('div', { class: 'grid-2' },
      el('div', { class: 'form' },
        field('Başlık', title, 'En fazla 6-7 kelime; soru ya da merak uyandıran bir cümle.'),
        field('Kanca yazısı (ilk 3 sn)', hook, 'Enter ile alt satıra geç; en fazla 2 satır.'),
        el('label', { class: 'field' }, el('span', { class: 'field-label' }, 'Aralıklar'), ranges, dur),
        el('div', { class: 'field' }, el('span', { class: 'field-label' }, 'Bu kesitte söylenenler'), said),
        el('div', { class: 'fields-2' }, field('Durum', status), field('Kim ilgileniyor', assignee)),
        el('div', { class: 'fields-2' }, field('Yayın tarihi', pdate), field('Hashtag', tags)),
        field('Notlar', notes)),
      el('div', { class: 'form' }, el('span', { class: 'field-label' }, 'Transkriptten seç'), tq, pickList, pickHint)),
    msg,
    el('div', { class: 'row-actions' },
      !isNew ? button('Sil', { variant: 'ghost', onClick: async () => {
        if (await confirmDialog(`“${clip.title}” kesiti silinsin mi?`, { ok: 'Sil', danger: true })) {
          try { await db.deleteClip(clip.id); dlg.close(); onSaved?.(); } catch (e) { fail(e); }
        }
      } }) : null,
      el('span', { class: 'spacer' }), button('Vazgeç', { onClick: () => dlg.close() }), save));

  form.onsubmit = async e => {
    e.preventDefault();
    msg.hidden = true;
    let r;
    try { r = parseRanges(ranges.value); } catch (err) { msg.textContent = err.message; msg.hidden = false; return; }
    const row = {
      title: title.value.trim(), hook: hook.value.trim(), ranges: r, hashtags: tags.value.trim(),
      status: status.value, assignee: assignee.value, publish_date: pdate.value || null, notes: notes.value.trim(),
    };
    if (!row.title) { msg.textContent = 'Başlık gir.'; msg.hidden = false; return; }
    save.disabled = true;
    try {
      if (isNew) await db.createClips([{ ...row, episode_id: ep.id, source: 'elle', sort: nextSort }]);
      else await db.updateClip(clip.id, row);
      dlg.close(); toast('Kaydedildi'); onSaved?.();
    } catch (err) { msg.textContent = db.errMsg(err); msg.hidden = false; save.disabled = false; }
  };
  const dlg = openDialog(form, { wide: true });
}

// ---------- Gemini önerisi ----------
function openSuggestDialog(ep, cues, existing, onDone) {
  const s = cache.settings || {};
  if (!s.gemini_key) {
    openDialog(el('div', { class: 'form' }, el('h2', {}, 'Gemini anahtarı yok'),
      el('p', {}, db.isAdmin() ? 'Ayarlar sayfasından ekibin Gemini API anahtarını gir.' : 'Yöneticinin Ayarlar sayfasından Gemini API anahtarını girmesi gerekiyor.'),
      el('div', { class: 'row-actions end' }, db.isAdmin() ? button('Ayarlara git', { variant: 'primary', onClick: () => { document.querySelector('dialog')?.close(); location.hash = '#/ayarlar'; } }) : null)));
    return;
  }
  if (!cues.length) { toast('Bu bölümün altyazısı yok. “Düzenle”den altyazı dosyasını yükle.'); return; }
  const count = el('select', {}, [5, 8, 10, 12].map(n => el('option', { value: n, selected: n === 8 }, `${n} öneri`)));
  const status = el('p', { class: 'muted small' });
  const list = el('div', { class: 'clips' });
  const go = button('Öner', { variant: 'accent' });
  const addBtn = button('Seçilenleri ekle', { variant: 'primary', disabled: true });
  let results = [], ctrl = null;

  go.onclick = async () => {
    go.disabled = true; addBtn.disabled = true; list.replaceChildren();
    status.textContent = 'Gemini transkripti okuyor… (20-60 sn sürebilir)';
    ctrl = new AbortController();
    try {
      results = await suggestClips({ key: s.gemini_key, model: s.model, title: ep.title, cues, count: +count.value, signal: ctrl.signal });
      const overlaps = r => existing.some(c => c.ranges.some(([a, b]) => r.ranges.some(([x, y]) => x < b && y > a)));
      list.replaceChildren(...results.map((r, i) => {
        r.checked = !overlaps(r);
        const cb = el('input', { type: 'checkbox', checked: r.checked, onchange: () => { r.checked = cb.checked; } });
        return el('label', { class: 'clip-row clickable' },
          el('div', { class: 'clip-no' }, cb),
          el('div', { class: 'stack tight' },
            el('strong', {}, r.title), el('div', {}, el('span', { class: 'clip-hook' }, r.hook)),
            el('div', { class: 'clip-meta' }, el('span', {}, rangesText(r.ranges)), el('span', {}, `${Math.round(rangesDuration(r.ranges))} sn`), el('span', {}, r.hashtags),
              overlaps(r) ? el('span', { class: 'chip st-onay' }, 'Mevcut bir kesitle çakışıyor') : null),
            el('div', { class: 'clip-reason' }, r.reason),
            el('details', {}, el('summary', { class: 'small muted' }, 'Söylenenler'), el('div', { class: 'said' }, cuesForRanges(cues, r.ranges).map(c => c.text).join(' ')))));
      }));
      status.textContent = `${results.length} öneri geldi. İstemediklerinin işaretini kaldır; eklediklerin “Önerildi” sütununa düşer.`;
      addBtn.disabled = false;
    } catch (e) { status.textContent = e.message; }
    finally { go.disabled = false; go.querySelector('span').textContent = 'Yeniden öner'; }
  };
  addBtn.onclick = async () => {
    const picked = results.filter(r => r.checked);
    if (!picked.length) { toast('Hiç öneri seçilmedi.'); return; }
    addBtn.disabled = true;
    try {
      await db.createClips(picked.map((r, i) => ({ ...r, episode_id: ep.id, source: 'gemini', status: 'oneri', sort: existing.length + i })));
      dlg.close(); toast(`${picked.length} öneri eklendi`); onDone();
    } catch (e) { fail(e); addBtn.disabled = false; }
  };
  const dlg = openDialog(el('div', { class: 'form' },
    el('h2', {}, '✨ Gemini ile Shorts önerisi'),
    el('p', { class: 'muted small' }, `Transkript (${cues.length} satır) Gemini’ye gönderilir. Model: ${s.model}. Aralıklar cümle sınırlarına otomatik oturtulur.`),
    el('div', { class: 'row' }, count, go), status, list,
    el('div', { class: 'row-actions end' }, button('Kapat', { onClick: () => dlg.close() }), addBtn)),
  { wide: true, onClose: () => ctrl?.abort() });
}

// ---------- Video üretimi ----------
async function renderClips(list, ep, cues, allSorted, onDone) {
  if (busyRender) { toast('Zaten bir video üretiliyor.'); return; }
  const file = videoFiles.get(ep.id);
  if (!file) {
    toast('Önce sağdaki “Video” kartından bu bölümün videosunu seç.', 4500);
    document.querySelector('.source-box input[type=file]')?.focus();
    return;
  }
  const opts = vopts();
  const bar = el('div'); const prog = el('div', { class: 'progress' }, bar);
  const label = el('p', { class: 'small muted' }, 'Hazırlanıyor…');
  const head = el('h2', {}, list.length > 1 ? `${list.length} Shorts üretiliyor` : `“${list[0].title}” üretiliyor`);
  const results = el('div', { class: 'stack' });
  const cancelBtn = button('Durdur', { variant: 'danger', onClick: () => { stopped = true; video.cancel(); } });
  const closeBtn = button('Kapat', { onClick: () => dlg.close() });
  closeBtn.hidden = true;
  let stopped = false;
  busyRender = true;
  const dlg = openDialog(el('div', { class: 'form' }, head,
    el('p', { class: 'muted small' }, `${video.QUALITY[opts.quality].label} · ${opts.mode === 'crop' ? 'tam ekran' : 'bulanık arka plan'} · altyazı: ${{ cumle: 'cümle', parca: '3-4 kelime', yok: 'yok' }[opts.subStyle]} · kanca: ${opts.hookOn ? (HOOK_PRESETS[opts.hookPreset]?.label || '').toLocaleLowerCase('tr-TR') : 'yok'}. Bu sekmeyi kapatma; bilgisayar uyku moduna geçmesin.`),
    prog, label, results, el('div', { class: 'row-actions end' }, cancelBtn, closeBtn)),
  { wide: list.length === 1, onClose: () => { if (!closeBtn.hidden) return; stopped = true; video.cancel(); } });
  dlg.addEventListener('cancel', e => { if (closeBtn.hidden) e.preventDefault(); });

  let done = 0;
  for (const [i, c] of list.entries()) {
    if (stopped) break;
    const n = allSorted.indexOf(c) + 1;
    const name = `${String(n).padStart(2, '0')}_${slugify(c.title)}.mp4`;
    const t0 = performance.now();
    try {
      const blob = await video.render(c, file, cues, opts, (p, text) => {
        const overall = (i + p) / list.length;
        bar.style.width = `${Math.round(overall * 100)}%`;
        label.textContent = list.length > 1 ? `${i + 1}/${list.length} · ${c.title} — ${text}` : text;
      });
      done++;
      const secs = Math.round((performance.now() - t0) / 1000);
      const dl = button('İndir', { small: true, variant: 'primary', onClick: () => downloadBlob(blob, name) });
      const row = el('div', { class: 'row' }, el('span', {}, `✓ ${name}`), el('span', { class: 'muted small' }, `${(blob.size / 1048576).toFixed(1)} MB · ${secs} sn’de üretildi`), el('span', { class: 'spacer' }), dl);
      if (list.length === 1) {
        const url = URL.createObjectURL(blob);
        results.append(el('video', { class: 'preview', src: url, controls: true, playsinline: true }), row);
      } else results.append(row);
      downloadBlob(blob, name);
      if (c.status === 'oneri' || c.status === 'onay') await db.updateClip(c.id, { status: 'kesildi' }).catch(() => {});
    } catch (e) {
      if (stopped) break;
      console.error(e);
      results.append(el('p', { class: 'form-error' }, `✗ ${c.title}: ${e.message}`));
    }
  }
  busyRender = false;
  bar.style.width = '100%';
  label.textContent = stopped ? `Durduruldu. ${done} video üretildi.` : `Bitti: ${done}/${list.length} video üretildi ve indirildi. Durumları “Kesildi” yapıldı.`;
  cancelBtn.hidden = true; closeBtn.hidden = false;
  if (done) onDone?.();
}

// ---------- Kapak ----------
const COVER_KEY = 'hpshorts-cover';
function coverPrefs() { try { return { layout: 'bulanik', preset: 'kenar', showLogo: true, showChannel: true, guide: true, ...JSON.parse(localStorage.getItem(COVER_KEY) || '{}') }; } catch { return { layout: 'bulanik', preset: 'kenar', showLogo: true, showChannel: true, guide: true }; } }

async function openCoverDialog(c, ep, allSorted, onDone) {
  const s = cache.settings || {};
  const p = coverPrefs();
  const save = patch => { Object.assign(p, patch); try { localStorage.setItem(COVER_KEY, JSON.stringify(p)); } catch { /* */ } };
  await cover.ensureFont();
  let logo = null;
  if (s.logo) { try { logo = await cover.loadImage(s.logo); } catch { /* */ } }

  const canvas = el('canvas', { class: 'cover-canvas', width: cover.W, height: cover.H });
  const text = el('textarea', { rows: 3 }); text.value = c.cover_text || c.title || '';
  const total = rangesDuration(c.ranges);
  const slider = el('input', { type: 'range', min: 0, max: Math.max(0.1, total).toFixed(1), step: 0.1, value: Math.min(1, total).toFixed(1), class: 'cover-slider' });
  const tLabel = el('span', { class: 'muted small' });
  const srcBox = el('div', { class: 'small muted' });
  let frame = null, frameReq = 0;

  const draw = () => cover.drawCover(canvas, { frame, layout: p.layout, text: text.value, preset: p.preset, logo, showLogo: p.showLogo, channel: s.channel_name || 'Huzur Pınarı', showChannel: p.showChannel, guide: p.guide });
  const loadFrame = async () => {
    const file = videoFiles.get(ep.id);
    const tt = cover.clipTimeToSource(c.ranges, +slider.value);
    tLabel.textContent = `Kesitin ${fmtTime(+slider.value, true)} anı (uzun videoda ${fmtTime(tt)})`;
    if (!file) { frame = null; draw(); return; }
    const my = ++frameReq;
    try { const f = await cover.grabFrame(file, tt); if (my === frameReq) { frame = f; draw(); } }
    catch (e) { srcBox.textContent = e.message; }
  };
  const showSrc = () => {
    srcBox.replaceChildren();
    if (videoFiles.get(ep.id)) { srcBox.append(`Kare kaynağı: ${videoFiles.get(ep.id).name}`); slider.disabled = false; return; }
    slider.disabled = true;
    const inp = el('input', { type: 'file', accept: 'video/*,.mp4,.mov,.mkv,.webm', onchange: () => { if (inp.files[0]) { videoFiles.set(ep.id, inp.files[0]); showSrc(); loadFrame(); } } });
    srcBox.append('Videodan kare almak için bölümün videosunu seç (yalnız bu tarayıcıda açılır):', inp);
  };
  let tmr; slider.oninput = () => { clearTimeout(tmr); tmr = setTimeout(loadFrame, 60); };
  text.oninput = draw;

  const seg = (key, items) => {
    const wrap = el('div', { class: 'seg seg-wrap', role: 'group' });
    for (const [val, label] of items) {
      const b = el('button', { type: 'button', 'aria-pressed': String(p[key] === val), onclick: () => {
        save({ [key]: val }); wrap.querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', String(x === b))); draw();
      } }, label);
      wrap.append(b);
    }
    return wrap;
  };
  const check = (key, label) => el('label', { class: 'row small' }, el('input', { type: 'checkbox', checked: p[key], onchange: e => { save({ [key]: e.target.checked }); draw(); } }), label);
  const opt = (label, control) => el('div', { class: 'opt-row' }, el('span', { class: 'field-label' }, label), control);
  const n = allSorted.indexOf(c) + 1;
  const fileName = `${String(n).padStart(2, '0')}_${slugify(c.title)}_kapak.png`;

  const dlBtn = button('PNG indir', { variant: 'primary', onClick: async () => {
    const was = p.guide; p.guide = false; draw();
    canvas.toBlob(async blob => {
      p.guide = was; draw();
      if (!blob) { toast('Kapak oluşturulamadı.'); return; }
      downloadBlob(blob, fileName);
      if (text.value.trim() !== (c.cover_text || '')) {
        try { Object.assign(c, await db.updateClip(c.id, { cover_text: text.value.trim() })); } catch (e) { fail(e); }
      }
    }, 'image/png');
  } });

  const dlg = openDialog(el('div', { class: 'form' },
    el('h2', {}, `Kapak — ${c.title}`),
    el('div', { class: 'cover-wrap' },
      el('div', { class: 'cover-side' }, canvas),
      el('div', { class: 'stack' },
        field('Kapak yazısı', text, 'Bir kelimeyi *yıldız* içine alırsan renkli olur. Örnek: Müminin en büyük *kaybı* nedir?'),
        el('div', { class: 'field' }, el('span', { class: 'field-label' }, 'Videodan kare'), slider, tLabel, srcBox),
        opt('Düzen', seg('layout', Object.entries(cover.LAYOUTS))),
        opt('Yazı', seg('preset', Object.entries(HOOK_PRESETS).map(([k, v]) => [k, v.label]))),
        el('div', { class: 'row' },
          check('showLogo', logo ? 'Logo' : 'Logo (Ayarlar’dan yüklenmemiş)'),
          check('showChannel', `Kanal adı (${s.channel_name || 'Huzur Pınarı'})`),
          check('guide', 'Güvenli alanı göster')),
        el('p', { class: 'muted small' }, 'Sarı kesikli çizgi, YouTube’un ana sayfada kapağı 4:5 kırptığında görünen alandır; yazı ve logo bunun içinde kalır. İndirilen PNG’de çizgi yoktur.'),
        el('p', { class: 'muted small' }, 'Yükleme: YouTube Studio → İçerik → Shorts → Shorts’u düzenle → Küçük resim → Dosya yükle.'),
        el('div', { class: 'row-actions end' }, button('Kapat', { onClick: () => dlg.close() }), dlBtn)))),
  { wide: true });
  showSrc(); draw(); loadFrame();
}

// ---------- Yayın bilgisi ----------
function openPublishDialog(c, ep, onDone) {
  const s = cache.settings || {};
  const tags = [s.default_tags, c.hashtags].filter(Boolean).join(' ').trim();
  const desc = [c.title, '', ep.youtube_url ? `Sohbetin tamamı: ${ep.youtube_url}` : '', '', tags].join('\n').replace(/\n{3,}/g, '\n\n').trim();
  const url = el('input', { type: 'url', value: c.short_url || '', placeholder: 'https://youtube.com/shorts/…' });
  const pdate = el('input', { type: 'date', value: c.publish_date || new Date().toISOString().slice(0, 10) });
  const box = (label, text) => el('div', { class: 'copy-box' },
    el('div', { class: 'row' }, el('span', { class: 'field-label' }, label), el('span', { class: 'spacer' }), button('Kopyala', { small: true, onClick: () => copyText(text, `${label} kopyalandı`) })),
    el('pre', {}, text));
  const dlg = openDialog(el('div', { class: 'form' },
    el('h2', {}, 'Yayın bilgisi'),
    box('Başlık', c.title), box('Açıklama', desc),
    ep.youtube_url ? el('p', { class: 'muted small' }, 'YouTube’da yüklerken “İlgili video” alanına uzun sohbeti seçmeyi unutma.') : null,
    el('div', { class: 'fields-2' }, field('Shorts linki', url), field('Yayın tarihi', pdate)),
    el('div', { class: 'row-actions end' },
      button('Kapat', { onClick: () => dlg.close() }),
      button('Yayınlandı olarak işaretle', { variant: 'primary', onClick: async () => {
        try { await db.updateClip(c.id, { status: 'yayin', short_url: url.value.trim(), publish_date: pdate.value || null }); dlg.close(); toast('Yayınlandı olarak işaretlendi'); onDone?.(); }
        catch (e) { fail(e); }
      } }))));
}

// ---------- Ayarlar ----------
async function renderSettings() {
  await loadShared();
  const admin = db.isAdmin();
  const s = cache.settings || {};

  // Ekip
  const teamBox = el('div');
  const drawTeam = () => teamBox.replaceChildren(...cache.team.map(t => el('div', { class: 'team-row' },
    el('div', { class: 'grow1' }, el('strong', {}, t.name || t.email.split('@')[0]), el('div', { class: 'muted small' }, t.email)),
    el('span', { class: 'chip' + (t.role === 'admin' ? ' st-kesildi' : '') }, t.role === 'admin' ? 'Yönetici' : 'Üye'),
    admin && t.email !== db.user.email.toLowerCase() ? [
      button(t.role === 'admin' ? 'Üye yap' : 'Yönetici yap', { small: true, variant: 'ghost', onClick: async () => { try { await db.updateMember(t.email, { role: t.role === 'admin' ? 'uye' : 'admin' }); renderSettings(); } catch (e) { fail(e); } } }),
      button('Çıkar', { small: true, variant: 'ghost', onClick: async () => { if (await confirmDialog(`${t.email} ekipten çıkarılsın mı?`, { ok: 'Çıkar', danger: true })) { try { await db.removeMember(t.email); renderSettings(); } catch (e) { fail(e); } } } }),
    ] : null)));
  drawTeam();
  const newEmail = el('input', { type: 'email', placeholder: 'uye@eposta.com' });
  const newName = el('input', { type: 'text', placeholder: 'Adı' });
  const myName = el('input', { type: 'text', value: db.member?.name || '', placeholder: 'Ekipte görünecek adın' });

  // Gemini
  const key = el('input', { type: 'password', value: s.gemini_key || '', placeholder: 'AIza…', autocomplete: 'off', disabled: !admin });
  const model = el('input', { type: 'text', value: s.model || '', disabled: !admin });
  const dtags = el('input', { type: 'text', value: s.default_tags || '', disabled: !admin });
  const chName = el('input', { type: 'text', value: s.channel_name || 'Huzur Pınarı', disabled: !admin });
  const logoImg = el('img', { class: 'logo-preview', alt: 'Kanal logosu', src: s.logo || undefined, hidden: !s.logo });
  const logoInput = el('input', { type: 'file', accept: 'image/png,image/svg+xml,image/webp,image/jpeg', hidden: !admin, onchange: async () => {
    const f = logoInput.files[0]; if (!f) return;
    try {
      const data = await cover.logoToDataUrl(f);
      await db.saveSettings({ logo: data }); cache.settings = await db.getSettings();
      logoImg.src = data; logoImg.hidden = false; toast('Logo kaydedildi');
    } catch (e) { fail(e); }
  } });
  const brandCard = el('div', { class: 'card stack' },
    el('h2', {}, 'Kapak: logo ve kanal adı'),
    el('p', { class: 'muted small' }, admin ? 'Shorts kapaklarında kullanılır. Şeffaf arka planlı PNG en iyi sonucu verir; en fazla 600 px’e küçültülür.' : 'Sadece yönetici değiştirebilir.'),
    el('div', { class: 'logo-box' }, logoImg, s.logo ? null : el('span', { class: 'muted small' }, 'Henüz logo yüklenmedi.')),
    logoInput,
    field('Kanal adı', chName),
    admin ? el('div', { class: 'row' },
      button('Kanal adını kaydet', { onClick: async () => { try { await db.saveSettings({ channel_name: chName.value.trim() }); cache.settings = await db.getSettings(); toast('Kaydedildi'); } catch (e) { fail(e); } } }),
      s.logo ? button('Logoyu kaldır', { variant: 'ghost', onClick: async () => { try { await db.saveSettings({ logo: '' }); renderSettings(); } catch (e) { fail(e); } } }) : null) : null);

  view().replaceChildren(
    el('div', { class: 'page-head' }, el('div', {}, el('h1', {}, 'Ayarlar'))),
    el('div', { class: 'grid-2' },
      el('div', { class: 'stack' },
        el('div', { class: 'card stack' },
          el('h2', {}, 'Ekip'),
          el('p', { class: 'muted small' }, 'Sadece bu listedeki e-posta adresleri siteye erişebilir. Yeni üye eklendikten sonra kendi e-postasıyla “Hesap oluştur” der (Emanet/Sefer hesabı varsa onunla girer).'),
          teamBox,
          admin ? el('form', { class: 'row', onsubmit: async e => {
            e.preventDefault();
            if (!/^\S+@\S+\.\S+$/.test(newEmail.value.trim())) { toast('Geçerli bir e-posta gir.'); return; }
            try { await db.addMember(newEmail.value, newName.value); toast('Üye eklendi'); renderSettings(); } catch (err) { fail(err); }
          } }, el('div', { class: 'grow2' }, newEmail), el('div', { class: 'grow1' }, newName), button('Ekle', { variant: 'primary', type: 'submit' })) : null),
        el('div', { class: 'card stack' },
          el('h2', {}, 'Gemini'),
          el('p', { class: 'muted small' }, admin
            ? 'Ekibin ortak anahtarı. Sadece ekip üyeleri okuyabilir; ücretsiz anahtarı Google AI Studio’dan alabilirsin.'
            : `Anahtar ${s.gemini_key ? 'tanımlı ✓' : 'henüz tanımlı değil'}. Sadece yönetici değiştirebilir.`),
          field('API anahtarı', key), field('Model', model, 'Bir İki Satır’daki ile aynı: gemini-3.5-flash-lite'),
          field('Her Shorts’a eklenecek hashtag’ler', dtags),
          admin ? el('div', {}, button('Kaydet', { variant: 'primary', onClick: async () => {
            try { await db.saveSettings({ gemini_key: key.value.trim(), model: model.value.trim() || 'gemini-3.5-flash-lite', default_tags: dtags.value.trim() }); cache.settings = await db.getSettings(); toast('Kaydedildi'); }
            catch (e) { fail(e); }
          } })) : null)),
      el('div', { class: 'stack' },
        brandCard,
        el('div', { class: 'card stack' },
          el('h2', {}, 'Hesabım'),
          el('p', {}, db.user.email),
          field('Adım', myName),
          el('div', { class: 'row-actions' },
            button('Adı kaydet', { onClick: async () => {
              try {
                await db.updateMember(db.user.email.toLowerCase(), { name: myName.value.trim() });
                db.member.name = myName.value.trim();
                await loadShared(); route(); toast('Kaydedildi');
              } catch (e) { fail(e); }
            } }),
            button('Çıkış yap', { variant: 'ghost', onClick: async () => { await db.signOut(); location.hash = '#/'; route(); } }))),
        el('div', { class: 'card stack' },
          el('h2', {}, 'Nasıl çalışır?'),
          el('ol', { class: 'small steps' },
            el('li', {}, 'Bölüm ekle: başlık, YouTube linki ve YouTube Studio’dan indirdiğin altyazı dosyası.'),
            el('li', {}, '“Gemini ile öner” ya da “Kesit ekle” ile Shorts’ları planla; ekip panoda onaylar ve görev alır.'),
            el('li', {}, 'Bölüm sayfasında uzun videoyu bilgisayarından seç, “Video üret”e bas. Video kendi tarayıcında işlenir, hiçbir yere yüklenmez.'),
            el('li', {}, '“Yayın bilgisi”nden başlık ve açıklamayı kopyala, yükledikten sonra “Yayınlandı” yap.')),
          el('p', { class: 'muted small' }, `${CONFIG.appName} ${CONFIG.version}`)))));
}

// ---------- Başlangıç ----------
async function start() {
  try { db.init(); } catch (e) { view().replaceChildren(el('p', { class: 'form-error' }, e.message)); return; }
  try {
    await db.loadSession();
    if (db.member) await loadShared();
  } catch (e) { fail(e); }
  db.onAuthChange(async ev => {
    if (ev === 'PASSWORD_RECOVERY') openNewPasswordDialog();
    if (ev === 'SIGNED_OUT') route();
  });
  window.addEventListener('hashchange', () => {
    if (busyRender) return;                       // üretim sürerken diyalog kapanmasın
    document.querySelectorAll('dialog[open]').forEach(d => d.close());
    route();
  });
  window.addEventListener('beforeunload', e => { if (busyRender) { e.preventDefault(); e.returnValue = ''; } });
  route();
}

function openNewPasswordDialog() {
  const pass = el('input', { type: 'password', autocomplete: 'new-password', placeholder: 'En az 6 karakter' });
  const dlg = openDialog(el('div', { class: 'form' }, el('h2', {}, 'Yeni şifre belirle'), field('Yeni şifre', pass),
    el('div', { class: 'row-actions end' }, button('Kaydet', { variant: 'primary', onClick: async () => {
      if (pass.value.length < 6) { toast('Şifre en az 6 karakter olmalı.'); return; }
      try { await db.changePassword(pass.value); dlg.close(); toast('Şifren değiştirildi.'); } catch (e) { fail(e); }
    } }))));
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
