-- Telegram-бот «Ми ❤️»: привʼязка Telegram до акаунта, одноразові коди, ранкове повідомлення.

-- Хто з якого Telegram-чату. pending — чого бот чекає від людини ('msg', 'la:<list_id>', 'say:<текст>').
create table if not exists public.tg_links (
  user_id uuid primary key references auth.users(id) on delete cascade,
  chat_id bigint not null unique,
  username text not null default '',
  pending text not null default '',
  linked_at timestamptz not null default now()
);
alter table public.tg_links enable row level security;
drop policy if exists tg_links_sel on public.tg_links;
drop policy if exists tg_links_del on public.tg_links;
-- застосунок бачить лише свою привʼязку й може її видалити; додає її тільки бот (service role)
create policy tg_links_sel on public.tg_links for select using (user_id = auth.uid());
create policy tg_links_del on public.tg_links for delete using (user_id = auth.uid());

-- Одноразові коди для t.me/<бот>?start=<код>, живуть 15 хвилин. Без політик RLS — доступ лише в функції.
create table if not exists public.tg_link_codes (
  code text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  expires_at timestamptz not null
);
alter table public.tg_link_codes enable row level security;

-- Ранкове повідомлення в Telegram: щодня о 06:00 UTC (08:00 за Києвом узимку, 09:00 улітку)
create or replace function public.tg_morning()
returns void language plpgsql security definer set search_path to 'public', 'extensions' as $$
declare c public.push_config;
begin
  select * into c from public.push_config where id = 1;
  if not found then return; end if;
  if not exists (select 1 from public.tg_links) then return; end if;
  perform net.http_post(
    url := regexp_replace(c.fn_url, '/push/?$', '/tg'),
    body := jsonb_build_object('kind', 'morning'),
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-push-secret', c.secret)
  );
end $$;
revoke all on function public.tg_morning() from public, anon, authenticated;

do $$
begin
  perform cron.unschedule('mi-tg-morning');
exception when others then null;
end $$;
select cron.schedule('mi-tg-morning', '0 6 * * *', 'select public.tg_morning()');
