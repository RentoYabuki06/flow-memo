-- 夜に「明日の朝のテーマ」を決める通知。night_minute が null の人には送らない
alter table public.push_settings
  add column night_minute int check (night_minute between 0 and 1435 and night_minute % 5 = 0),
  add column last_night_on date;
grant insert (night_minute), update (night_minute) on public.push_settings to authenticated;

-- 時刻を過ぎて3時間以内で、その日にまだ送っていないか
create function flow_memo_private.push_due(p_minute int, p_last date, p_local timestamp) returns boolean
language sql immutable set search_path = '' as $$
  select p_minute is not null
    and (p_last is null or p_last < p_local::date)
    and extract(epoch from p_local::time) / 60 between p_minute and p_minute + 180;
$$;
revoke execute on function flow_memo_private.push_due(int, date, timestamp) from public, anon, authenticated;

create or replace function public.push_claim_due(p_now timestamptz default now()) returns table (endpoint text)
language sql security definer set search_path = '' as $$
  with due as (
    update public.push_settings s set
      last_sent_on = case when flow_memo_private.push_due(s.send_minute, s.last_sent_on, p_now at time zone s.time_zone)
        then (p_now at time zone s.time_zone)::date else s.last_sent_on end,
      last_night_on = case when flow_memo_private.push_due(s.night_minute, s.last_night_on, p_now at time zone s.time_zone)
        then (p_now at time zone s.time_zone)::date else s.last_night_on end
    where (flow_memo_private.push_due(s.send_minute, s.last_sent_on, p_now at time zone s.time_zone)
        or flow_memo_private.push_due(s.night_minute, s.last_night_on, p_now at time zone s.time_zone))
      and exists (select 1 from public.push_subscriptions p where p.user_id = s.user_id)
    returning s.user_id
  )
  select p.endpoint from public.push_subscriptions p join due using (user_id);
$$;

create or replace function flow_memo_private.push_tick() returns void
language plpgsql security definer set search_path = '' as $$
declare c flow_memo_private.push_config;
begin
  select * into c from flow_memo_private.push_config;
  if c.function_url is null then return; end if;
  if not exists (
    select 1 from public.push_settings s
    where (flow_memo_private.push_due(s.send_minute, s.last_sent_on, now() at time zone s.time_zone)
        or flow_memo_private.push_due(s.night_minute, s.last_night_on, now() at time zone s.time_zone))
      and exists (select 1 from public.push_subscriptions p where p.user_id = s.user_id)
  ) then return; end if;
  perform net.http_post(
    url := c.function_url,
    headers := jsonb_build_object('content-type', 'application/json', 'x-cron-token', c.cron_token),
    body := '{"action":"daily"}'::jsonb,
    timeout_milliseconds := 20000);
end $$;
