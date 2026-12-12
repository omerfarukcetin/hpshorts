// Supabase: oturum, ekip ve ortak veriler (bölümler, kesitler, ayarlar).
import { CONFIG } from './config.js';

let sb = null;
export let user = null;
export let member = null;             // { email, name, role } — ekipte değilse null

const AUTH_ERR = {
  'Invalid login credentials': 'E-posta veya şifre hatalı.',
  'Email not confirmed': 'E-posta adresin henüz onaylanmamış. Gelen kutundaki bağlantıya tıkla.',
  'User already registered': 'Bu e-posta ile zaten bir hesap var. Giriş yap.',
};
export function errMsg(e) {
  const m = e?.message || String(e || '');
  if (AUTH_ERR[m]) return AUTH_ERR[m];
  if (/rate limit/i.test(m)) return 'Çok fazla deneme yapıldı. Birkaç dakika sonra tekrar dene.';
  if (/shorts_|relation|schema cache|does not exist|function .* not find/i.test(m)) return 'Bulut tabloları kurulmamış. Supabase SQL Editor’de supabase/shorts.sql dosyasını çalıştır.';
  if (/JWT|token|401/i.test(m)) return 'Oturum süresi dolmuş olabilir. Çıkış yapıp yeniden gir.';
  if (/permission|policy|row-level/i.test(m)) return 'Bu işlem için yetkin yok.';
  if (/fetch|network|Failed to/i.test(m)) return 'Sunucuya ulaşılamadı. İnternet bağlantını kontrol et.';
  return m;
}
const ok = ({ data, error }) => { if (error) throw error; return data; };

export function init() {
  if (!window.supabase?.createClient) throw new Error('Supabase kütüphanesi yüklenemedi.');
  sb = window.supabase.createClient(CONFIG.supabaseUrl, CONFIG.supabaseKey, {
    auth: { persistSession: true, autoRefreshToken: true, storageKey: 'hpshorts-auth' },
  });
  return sb;
}

export async function loadSession() {
  const { data } = await sb.auth.getSession();
  user = data.session?.user || null;
  member = null;
  if (user) await loadMember();
  return user;
}

async function loadMember() {
  const email = (user.email || '').toLowerCase();
  let rows = ok(await sb.from('shorts_team').select('*').eq('email', email));
  if (!rows.length) {
    // Ekip boşsa ilk giren yönetici olur (SQL'deki shorts_claim_admin)
    const claimed = ok(await sb.rpc('shorts_claim_admin'));
    if (claimed) rows = ok(await sb.from('shorts_team').select('*').eq('email', email));
  }
  member = rows[0] || null;
}

export const isAdmin = () => member?.role === 'admin';

export async function signIn(email, password) {
  const { error } = await sb.auth.signInWithPassword({ email, password });
  if (error) throw error;
  await loadSession();
}
export async function signUp(email, password) {
  const { data, error } = await sb.auth.signUp({ email, password, options: { emailRedirectTo: location.origin + location.pathname } });
  if (error) throw error;
  if (data.session) { await loadSession(); return 'signed-in'; }
  return 'confirm';
}
export async function resetPassword(email) {
  const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname });
  if (error) throw error;
}
export async function changePassword(password) {
  const { error } = await sb.auth.updateUser({ password });
  if (error) throw error;
}
export async function signOut() { await sb.auth.signOut(); user = null; member = null; }
export const onAuthChange = fn => sb.auth.onAuthStateChange((ev) => fn(ev));

// ---------- Ekip ----------
export const listTeam = async () => ok(await sb.from('shorts_team').select('*').order('added_at'));
export const addMember = async (email, name, role = 'uye') =>
  ok(await sb.from('shorts_team').upsert({ email: email.trim().toLowerCase(), name: name.trim(), role }).select());
export const removeMember = async email => ok(await sb.from('shorts_team').delete().eq('email', email));
export const updateMember = async (email, patch) => ok(await sb.from('shorts_team').update(patch).eq('email', email));

// ---------- Ayarlar ----------
export const getSettings = async () => ok(await sb.from('shorts_settings').select('*').eq('id', 1).maybeSingle()) || {};
export const saveSettings = async patch => ok(await sb.from('shorts_settings').update(patch).eq('id', 1));

// ---------- Bölümler ----------
export const listEpisodes = async () =>
  ok(await sb.from('shorts_episodes').select('id,title,youtube_url,duration,created_by,created_at,updated_at').order('created_at', { ascending: false }));
export const getEpisode = async id => ok(await sb.from('shorts_episodes').select('*').eq('id', id).maybeSingle());
export const createEpisode = async ep => ok(await sb.from('shorts_episodes').insert(ep).select().single());
export const updateEpisode = async (id, patch) => ok(await sb.from('shorts_episodes').update(patch).eq('id', id));
export const deleteEpisode = async id => ok(await sb.from('shorts_episodes').delete().eq('id', id));

// ---------- Kesitler ----------
export const listClips = async (episodeId) => {
  let q = sb.from('shorts_clips').select('*').neq('status', 'iptal');
  if (episodeId) q = q.eq('episode_id', episodeId);
  return ok(await q.order('sort').order('created_at'));
};
export const createClips = async rows => ok(await sb.from('shorts_clips').insert(rows).select());
export const updateClip = async (id, patch) => ok(await sb.from('shorts_clips').update(patch).eq('id', id).select().single());
export const deleteClip = async id => ok(await sb.from('shorts_clips').delete().eq('id', id));
