-- «Ми ❤️» — схема бази даних Supabase
-- Виконайте цей файл повністю в Supabase → SQL Editor → New query → Run.
-- Кожна таблиця захищена RLS: користувач бачить лише дані своєї пари.

create extension if not exists pgcrypto;

-- ───────── Пари та учасники ─────────
create table if not exists public.couples (
  id uuid primary key default gen_random_uuid(),
  start_date date,
  invite_code text unique not null,
  created_by uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

create table if not exists public.couple_members (
  user_id uuid primary key references auth.users(id) on delete cascade, -- одна людина = одна пара
  couple_id uuid not null references public.couples(id) on delete cascade,
  display_name text not null default '',
  joined_at timestamptz not null default now()
);
create index if not exists couple_members_couple_idx on public.couple_members(couple_id);

-- Перевірка членства (security definer, щоб уникнути рекурсії RLS)
create or replace function public.is_member(cid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.couple_members where couple_id = cid and user_id = auth.uid());
$$;

create or replace function public.is_member_text(cid text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.couple_members where couple_id::text = cid and user_id = auth.uid());
$$;

-- ───────── Дані пари ─────────
create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  couple_id uuid not null references public.couples(id) on delete cascade,
  author_id uuid not null references auth.users(id) on delete cascade,
  text text not null check (char_length(text) between 1 and 500),
  created_at timestamptz not null default now()
);

create table if not exists public.photos (
  id uuid primary key default gen_random_uuid(),
  couple_id uuid not null references public.couples(id) on delete cascade,
  author_id uuid not null references auth.users(id) on delete cascade,
  path text not null,
  caption text,
  created_at timestamptz not null default now()
);

create table if not exists public.notes (
  id uuid primary key default gen_random_uuid(),
  couple_id uuid not null references public.couples(id) on delete cascade,
  author_id uuid not null references auth.users(id) on delete cascade,
  title text not null default '',
  body text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null
);

create table if not exists public.events (
  id uuid primary key default gen_random_uuid(),
  couple_id uuid not null references public.couples(id) on delete cascade,
  author_id uuid not null references auth.users(id) on delete cascade,
  title text not null check (char_length(title) between 1 and 120),
  date date not null,
  kind text not null default 'event' check (kind in ('event','anniversary','moment')),
  yearly boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.reminders (
  id uuid primary key default gen_random_uuid(),
  couple_id uuid not null references public.couples(id) on delete cascade,
  author_id uuid not null references auth.users(id) on delete cascade,
  text text not null check (char_length(text) between 1 and 200),
  remind_at timestamptz,
  done boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists messages_couple_idx on public.messages(couple_id, created_at desc);
create index if not exists photos_couple_idx on public.photos(couple_id, created_at desc);
create index if not exists notes_couple_idx on public.notes(couple_id, updated_at desc);
create index if not exists events_couple_idx on public.events(couple_id, date);
create index if not exists reminders_couple_idx on public.reminders(couple_id, remind_at);

-- Автор і час останньої зміни нотатки
create or replace function public.touch_note() returns trigger language plpgsql as $$
begin new.updated_at := now(); new.updated_by := auth.uid(); return new; end $$;
drop trigger if exists notes_touch on public.notes;
create trigger notes_touch before update on public.notes for each row execute function public.touch_note();

-- ───────── RLS ─────────
alter table public.couples enable row level security;
alter table public.couple_members enable row level security;
alter table public.messages enable row level security;
alter table public.photos enable row level security;
alter table public.notes enable row level security;
alter table public.events enable row level security;
alter table public.reminders enable row level security;

drop policy if exists couples_sel on public.couples;
drop policy if exists couples_upd on public.couples;
create policy couples_sel on public.couples for select using (public.is_member(id));
create policy couples_upd on public.couples for update using (public.is_member(id)) with check (public.is_member(id));

drop policy if exists members_sel on public.couple_members;
drop policy if exists members_upd on public.couple_members;
drop policy if exists members_del on public.couple_members;
create policy members_sel on public.couple_members for select using (public.is_member(couple_id));
create policy members_upd on public.couple_members for update using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy members_del on public.couple_members for delete using (user_id = auth.uid());

do $$
declare t text;
begin
  foreach t in array array['messages','photos','notes','events','reminders'] loop
    execute format('drop policy if exists %1$s_sel on public.%1$s', t);
    execute format('drop policy if exists %1$s_ins on public.%1$s', t);
    execute format('drop policy if exists %1$s_upd on public.%1$s', t);
    execute format('drop policy if exists %1$s_del on public.%1$s', t);
    execute format('create policy %1$s_sel on public.%1$s for select using (public.is_member(couple_id))', t);
    execute format('create policy %1$s_ins on public.%1$s for insert with check (public.is_member(couple_id) and author_id = auth.uid())', t);
    execute format('create policy %1$s_upd on public.%1$s for update using (public.is_member(couple_id)) with check (public.is_member(couple_id))', t);
    execute format('create policy %1$s_del on public.%1$s for delete using (public.is_member(couple_id))', t);
  end loop;
end $$;

-- Фото та повідомлення може видаляти лише автор
drop policy if exists photos_del on public.photos;
create policy photos_del on public.photos for delete using (public.is_member(couple_id) and author_id = auth.uid());
drop policy if exists messages_del on public.messages;
create policy messages_del on public.messages for delete using (public.is_member(couple_id) and author_id = auth.uid());
drop policy if exists messages_upd on public.messages;
create policy messages_upd on public.messages for update using (author_id = auth.uid()) with check (author_id = auth.uid());

-- ───────── Створення пари та приєднання за кодом ─────────
create or replace function public.create_couple(p_start date, p_name text)
returns public.couples language plpgsql security definer set search_path = public as $$
declare c public.couples; code text;
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  if exists (select 1 from couple_members where user_id = auth.uid()) then raise exception 'already_in_couple'; end if;
  loop
    code := upper(substr(translate(encode(gen_random_bytes(8), 'base64'), '+/=0O1IL', ''), 1, 6));
    exit when length(code) = 6 and not exists (select 1 from couples where invite_code = code);
  end loop;
  insert into couples(start_date, invite_code, created_by) values (p_start, code, auth.uid()) returning * into c;
  insert into couple_members(couple_id, user_id, display_name) values (c.id, auth.uid(), coalesce(nullif(trim(p_name), ''), 'Я'));
  return c;
end $$;

create or replace function public.join_couple(p_code text, p_name text)
returns public.couples language plpgsql security definer set search_path = public as $$
declare c public.couples; n int;
begin
  if auth.uid() is null then raise exception 'not_authenticated'; end if;
  if exists (select 1 from couple_members where user_id = auth.uid()) then raise exception 'already_in_couple'; end if;
  select * into c from couples where invite_code = upper(trim(p_code)) for update;
  if not found then raise exception 'invalid_code'; end if;
  select count(*) into n from couple_members where couple_id = c.id;
  if n >= 2 then raise exception 'couple_full'; end if;
  insert into couple_members(couple_id, user_id, display_name) values (c.id, auth.uid(), coalesce(nullif(trim(p_name), ''), 'Я'));
  return c;
end $$;

revoke all on function public.create_couple(date, text) from public, anon;
revoke all on function public.join_couple(text, text) from public, anon;
grant execute on function public.create_couple(date, text) to authenticated;
grant execute on function public.join_couple(text, text) to authenticated;

-- ───────── Сховище фото (приватне) ─────────
-- Шлях файлу: <couple_id>/<uuid>.jpg — доступ лише учасникам пари
insert into storage.buckets (id, name, public) values ('photos', 'photos', false)
on conflict (id) do update set public = false;

drop policy if exists "mi photos read" on storage.objects;
drop policy if exists "mi photos insert" on storage.objects;
drop policy if exists "mi photos delete" on storage.objects;
create policy "mi photos read" on storage.objects for select to authenticated
  using (bucket_id = 'photos' and public.is_member_text((storage.foldername(name))[1]));
create policy "mi photos insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'photos' and public.is_member_text((storage.foldername(name))[1]));
create policy "mi photos delete" on storage.objects for delete to authenticated
  using (bucket_id = 'photos' and public.is_member_text((storage.foldername(name))[1]));

-- ───────── Синхронізація в реальному часі ─────────
alter table public.messages replica identity full;
alter table public.photos replica identity full;
alter table public.notes replica identity full;
alter table public.events replica identity full;
alter table public.reminders replica identity full;
alter table public.couple_members replica identity full;

do $$
declare t text;
begin
  foreach t in array array['couples','couple_members','messages','photos','notes','events','reminders'] loop
    begin
      execute format('alter publication supabase_realtime add table public.%I', t);
    exception when duplicate_object then null;
    end;
  end loop;
end $$;

-- 18+: сесії (таймер/вручну) і місця (вже були / хочемо). Лише для учасників пари, без пуш-сповіщень.
-- create table public.intim_sessions (id uuid pk, couple_id uuid → couples, author_id uuid, started_at timestamptz, ended_at timestamptz null, place text, note text, created_at);
-- create table public.intim_places (id uuid pk, couple_id uuid → couples, author_id uuid, name text, status text check in ('wish','done'), created_at);
-- RLS: select/update/delete — is_member(couple_id); insert — is_member(couple_id) and author_id = auth.uid(). Обидві таблиці в supabase_realtime.

-- Реакції й відповіді: messages.reply_to uuid → messages(id) on delete set null, messages.reactions jsonb {user_id: emoji}.
-- RPC react_message(p_id, p_emoji) — security definer, перевіряє is_member, ставить/знімає реакцію, шле пуш автору.
-- Настрій дня: public.moods (couple_id, author_id, day, mood, note), unique(author_id, day); push на insert.
-- Котик кличе: pets.alert_at + pg_cron 'mi-pet-alerts' (*/15) → pet_alerts() → push {kind:'pet'}.

-- Списки: public.lists (title, kind shop|check, hidden — бачить лише автор) і public.list_items (text, category, done, added_by, done_by).
-- RLS через can_see_list(); обидві таблиці в realtime (list_items без фільтра — RLS обмежує).
-- Капсули часу: public.capsules (title, body, open_at). Партнер бачить вміст лише з open_at; до того — capsule_teasers() без тексту.
-- pg_cron 'mi-capsules' щодня о 08:05 UTC → capsule_open_push(); тригер capsules_push — сповіщення про нову капсулу (без тексту).

-- ───── Шифрування фото та позначка 18+ ─────
-- key_check — зашифрований маркер для перевірки ключа пари (самого ключа на сервері немає)
alter table public.couples add column if not exists key_check text;
alter table public.photos add column if not exists enc boolean not null default false;
alter table public.photos add column if not exists adult boolean not null default false;

-- Зашифровані фото вантажаться як application/octet-stream
update storage.buckets set allowed_mime_types = array['image/jpeg','image/png','image/webp','image/heic','image/heif','image/gif','application/octet-stream'] where id = 'photos';

-- ── API-ключі для Muse (асистент від Meta) ──
-- api_keys(id, couple_id, user_id, name, prefix, key_hash sha256, created_at, last_used_at); RLS: власник бачить свої.
-- RPC create_api_key(p_name) → повертає ключ 'mi_…' один раз (зберігається лише хеш); revoke_api_key(p_id).
-- Edge function muse-api (verify_jwt=false, Bearer mi_…): lists, items, reminders, events, notes, moods, messages. Документація: muse.md
