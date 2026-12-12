-- Shorts Atölyesi — Supabase tabloları
-- Emanet, Sefer ve Bir İki Satır ile AYNI Supabase projesinde, ayrı tablolar.
-- Supabase paneli → SQL Editor → New query → bu dosyanın tamamını yapıştır → "Run".
-- Birden çok kez çalıştırılabilir; mevcut veriyi silmez.
--
-- Çalıştırdıktan sonra siteye HEMEN kendi hesabınla gir: ekip boşken ilk giren yönetici olur.
--
-- Erişim modeli: Yalnızca shorts_team tablosunda e-postası olan hesaplar bu tablolara erişebilir.
-- Aynı projede Emanet/Sefer hesabı olan ama ekipte olmayan biri hiçbir şey göremez.

create extension if not exists pgcrypto;

-- 1) Ekip üyeleri
create table if not exists public.shorts_team (
  email     text primary key check (email = lower(email)),
  name      text not null default '',
  role      text not null default 'uye' check (role in ('admin', 'uye')),
  added_at  timestamptz not null default now()
);
alter table public.shorts_team enable row level security;

-- Oturumdaki kullanıcı ekipte mi / yönetici mi? (security definer: RLS döngüsüne girmeden kontrol eder)
create or replace function public.shorts_is_member() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.shorts_team where email = lower(coalesce(auth.jwt() ->> 'email', '')));
$$;
create or replace function public.shorts_is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.shorts_team where email = lower(coalesce(auth.jwt() ->> 'email', '')) and role = 'admin');
$$;
revoke all on function public.shorts_is_member() from public, anon;
revoke all on function public.shorts_is_admin() from public, anon;
grant execute on function public.shorts_is_member() to authenticated;
grant execute on function public.shorts_is_admin() to authenticated;

drop policy if exists "shorts_team_oku" on public.shorts_team;
create policy "shorts_team_oku" on public.shorts_team for select to authenticated using (public.shorts_is_member());
drop policy if exists "shorts_team_yonet" on public.shorts_team;
create policy "shorts_team_yonet" on public.shorts_team for all to authenticated
  using (public.shorts_is_admin()) with check (public.shorts_is_admin());
revoke all on public.shorts_team from anon;
grant select, insert, update, delete on public.shorts_team to authenticated;

-- 2) Ekip ayarları (tek satır): ortak Gemini anahtarı ve model.
--    Anahtarı yalnızca ekip üyeleri okuyabilir, yalnızca yönetici değiştirebilir.
create table if not exists public.shorts_settings (
  id          int primary key default 1 check (id = 1),
  gemini_key  text not null default '',
  model       text not null default 'gemini-3.5-flash-lite',
  channel_url text not null default 'https://www.youtube.com/c/HuzurPinariTV',
  default_tags text not null default '#islam #sohbet',
  updated_at  timestamptz not null default now()
);
insert into public.shorts_settings (id) values (1) on conflict (id) do nothing;
alter table public.shorts_settings enable row level security;
drop policy if exists "shorts_settings_oku" on public.shorts_settings;
create policy "shorts_settings_oku" on public.shorts_settings for select to authenticated using (public.shorts_is_member());
drop policy if exists "shorts_settings_yaz" on public.shorts_settings;
create policy "shorts_settings_yaz" on public.shorts_settings for update to authenticated
  using (public.shorts_is_admin()) with check (public.shorts_is_admin());
revoke all on public.shorts_settings from anon;
grant select, update on public.shorts_settings to authenticated;

-- 3) Bölümler (uzun videolar) ve transkriptleri
create table if not exists public.shorts_episodes (
  id          uuid primary key default gen_random_uuid(),
  title       text not null,
  youtube_url text not null default '',
  srt         text not null default '',          -- altyazı dosyasının ham metni (SRT / VTT / SBV)
  duration    numeric not null default 0,        -- saniye
  created_by  text not null default lower(coalesce(auth.jwt() ->> 'email', '')),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
alter table public.shorts_episodes enable row level security;
drop policy if exists "shorts_episodes_ekip" on public.shorts_episodes;
create policy "shorts_episodes_ekip" on public.shorts_episodes for all to authenticated
  using (public.shorts_is_member()) with check (public.shorts_is_member());
revoke all on public.shorts_episodes from anon;
grant select, insert, update, delete on public.shorts_episodes to authenticated;

-- 4) Shorts kesitleri
create table if not exists public.shorts_clips (
  id           uuid primary key default gen_random_uuid(),
  episode_id   uuid not null references public.shorts_episodes (id) on delete cascade,
  title        text not null default '',
  hook         text not null default '',          -- ilk saniyelerde ekrandaki büyük yazı
  ranges       jsonb not null default '[]'::jsonb, -- [[başlangıç_sn, bitiş_sn], ...]
  hashtags     text not null default '',
  reason       text not null default '',          -- Gemini'nin gerekçesi
  status       text not null default 'oneri' check (status in ('oneri', 'onay', 'kesildi', 'yayin', 'iptal')),
  assignee     text not null default '',          -- ekip üyesinin e-postası
  publish_date date,
  short_url    text not null default '',          -- yayınlanan Shorts linki
  notes        text not null default '',
  source       text not null default 'elle' check (source in ('elle', 'gemini')),
  sort         int not null default 0,
  created_by   text not null default lower(coalesce(auth.jwt() ->> 'email', '')),
  updated_by   text not null default '',
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index if not exists shorts_clips_episode_idx on public.shorts_clips (episode_id);
alter table public.shorts_clips enable row level security;
drop policy if exists "shorts_clips_ekip" on public.shorts_clips;
create policy "shorts_clips_ekip" on public.shorts_clips for all to authenticated
  using (public.shorts_is_member()) with check (public.shorts_is_member());
revoke all on public.shorts_clips from anon;
grant select, insert, update, delete on public.shorts_clips to authenticated;

-- 6) Kapak tasarımı için eklenen alanlar (sonradan eklendi; tekrar çalıştırmak güvenli)
alter table public.shorts_settings add column if not exists logo text not null default '';          -- PNG data URL
alter table public.shorts_settings add column if not exists channel_name text not null default 'Huzur Pınarı';
alter table public.shorts_clips add column if not exists cover_text text not null default '';

-- updated_at / updated_by otomatik
create or replace function public.shorts_touch() returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  if tg_table_name = 'shorts_clips' then
    new.updated_by := lower(coalesce(auth.jwt() ->> 'email', ''));
  end if;
  return new;
end $$;
drop trigger if exists shorts_episodes_touch on public.shorts_episodes;
create trigger shorts_episodes_touch before update on public.shorts_episodes for each row execute function public.shorts_touch();
drop trigger if exists shorts_clips_touch on public.shorts_clips;
create trigger shorts_clips_touch before insert or update on public.shorts_clips for each row execute function public.shorts_touch();
drop trigger if exists shorts_settings_touch on public.shorts_settings;
create trigger shorts_settings_touch before update on public.shorts_settings for each row execute function public.shorts_touch();

-- 5) İLK YÖNETİCİ: Ekip listesi boşken siteye ilk giriş yapan hesap yönetici olur.
--    Bu dosyayı çalıştırdıktan hemen sonra siteye kendi hesabınla gir. Liste dolduktan sonra
--    bu fonksiyon hiçbir şey yapmaz; yeni üyeleri yönetici siteden ekler.
create or replace function public.shorts_claim_admin() returns boolean
language plpgsql security definer set search_path = public as $$
declare em text := lower(coalesce(auth.jwt() ->> 'email', ''));
begin
  if em = '' then return false; end if;
  lock table public.shorts_team in exclusive mode;
  if exists (select 1 from public.shorts_team) then return false; end if;
  insert into public.shorts_team (email, name, role) values (em, '', 'admin');
  return true;
end $$;
revoke all on function public.shorts_claim_admin() from public, anon;
grant execute on function public.shorts_claim_admin() to authenticated;
