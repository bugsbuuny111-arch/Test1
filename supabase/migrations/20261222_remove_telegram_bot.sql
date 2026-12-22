-- Telegram-бот «Ми» більше не потрібен: прибираємо ранкову розсилку, функцію й таблиці привʼязок.
do $$ begin perform cron.unschedule('mi-tg-morning'); exception when others then null; end $$;
drop function if exists public.tg_morning();
drop table if exists public.tg_link_codes;
drop table if exists public.tg_links;
