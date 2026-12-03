-- Next-day YES/NO confirmation (8pm Miami).
-- Run this in the Supabase SQL editor.

alter table public.trips
  add column if not exists next_day_confirm text,
  add column if not exists next_day_confirm_for_date date,
  add column if not exists next_day_confirm_sent_at timestamptz,
  add column if not exists next_day_confirm_sent_on date,
  add column if not exists next_day_confirm_at timestamptz,
  add column if not exists next_day_confirm_token_hash text;

comment on column public.trips.next_day_confirm is 'null | sent | yes | no — customer reply for tomorrow delivery';

create index if not exists idx_trips_next_day_confirm
  on public.trips (date, next_day_confirm)
  where is_deleted is not true;

create index if not exists idx_trips_next_day_token
  on public.trips (next_day_confirm_token_hash)
  where next_day_confirm_token_hash is not null;

-- Optional: schedule the sender every 15 minutes. The function only sends
-- when Miami local time is 8:00–8:20pm, and skips trips already emailed today.
-- Replace PROJECT_REF and CRON_SECRET before running this block.
--
-- Extensions (Dashboard → Database → Extensions): pg_cron, pg_net
--
-- select cron.unschedule('next-day-confirm-miami')
--  where exists (select 1 from cron.job where jobname = 'next-day-confirm-miami');
--
-- select cron.schedule(
--   'next-day-confirm-miami',
--   '*/15 * * * *',
--   $$
--   select net.http_post(
--     url := 'https://PROJECT_REF.supabase.co/functions/v1/next-day-confirm-send',
--     headers := '{"Content-Type": "application/json", "Authorization": "Bearer CRON_SECRET"}'::jsonb,
--     body := '{}'::jsonb
--   );
--   $$
-- );
