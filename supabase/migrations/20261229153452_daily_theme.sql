-- 毎日のテーマの通知。
-- 送るのは中身のない合図だけで、テーマも本文もここには置かない。

create table public.push_settings (
  user_id uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  send_minute int not null default 420 check (send_minute between 0 and 1435 and send_minute % 5 = 0),
  time_zone text not null default 'Asia/Tokyo',
  last_sent_on date
);

-- 宛先は、主要なブラウザーの配信サービスだけに限る（関数に任意のURLへアクセスさせない）
create table public.push_subscriptions (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  endpoint text not null check (
    char_length(endpoint) <= 2000 and
    endpoint ~ '^https://(fcm\.googleapis\.com|([a-z0-9-]+\.)*push\.apple\.com|updates\.push\.services\.mozilla\.com|([a-z0-9-]+\.)*notify\.windows\.com)/'),
  created_at timestamptz not null default now(),
  primary key (user_id, endpoint)
);

create function public.check_time_zone() returns trigger
language plpgsql set search_path = '' as $$
begin
  perform now() at time zone new.time_zone;
  return new;
end $$;
create trigger push_settings_time_zone before insert or update on public.push_settings
  for each row execute function public.check_time_zone();

do $$
declare t text;
begin
  foreach t in array array['push_settings', 'push_subscriptions'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
    execute format(
      'create policy owner_only on public.%I for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()))', t);
    execute format('revoke all on public.%I from anon, authenticated, public', t);
  end loop;
end $$;
grant select, delete on public.push_settings, public.push_subscriptions to authenticated;
grant insert (send_minute, time_zone), update (send_minute, time_zone) on public.push_settings to authenticated;
grant insert (endpoint), update (endpoint) on public.push_subscriptions to authenticated;

-- 署名鍵と、定期実行だけが知る合言葉。API から見えないスキーマに置く
create schema flow_memo_private;
revoke all on schema flow_memo_private from public;
create table flow_memo_private.push_config (
  only_row boolean primary key default true check (only_row),
  cron_token text not null default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  vapid jsonb,
  function_url text
);
insert into flow_memo_private.push_config default values;

-- 以下はサーバー用の鍵（service_role）だけが呼べる

create function public.push_config() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('cronToken', cron_token, 'vapid', vapid) from flow_memo_private.push_config;
$$;

-- 鍵は最初の1回だけ保存し、同時に呼ばれても先のものを使う
create function public.push_save_vapid(p_vapid jsonb) returns jsonb
language sql security definer set search_path = '' as $$
  update flow_memo_private.push_config set vapid = coalesce(vapid, p_vapid) returning vapid;
$$;

-- 送る時刻になった人の宛先を返し、その日は送信済みにする。遅れても3時間以内なら送る
create function public.push_claim_due(p_now timestamptz default now()) returns table (endpoint text)
language sql security definer set search_path = '' as $$
  with due as (
    update public.push_settings s set last_sent_on = (p_now at time zone s.time_zone)::date
    where (s.last_sent_on is null or s.last_sent_on < (p_now at time zone s.time_zone)::date)
      and extract(epoch from (p_now at time zone s.time_zone)::time) / 60 between s.send_minute and s.send_minute + 180
      and exists (select 1 from public.push_subscriptions p where p.user_id = s.user_id)
    returning s.user_id
  )
  select p.endpoint from public.push_subscriptions p join due using (user_id);
$$;

create function public.push_endpoints(p_user uuid) returns table (endpoint text)
language sql stable security definer set search_path = '' as $$
  select endpoint from public.push_subscriptions where user_id = p_user;
$$;

create function public.push_forget(p_endpoint text) returns void
language sql security definer set search_path = '' as $$
  delete from public.push_subscriptions where endpoint = p_endpoint;
$$;

-- 5分ごとに動く。送る相手がいるときだけ関数を呼ぶ
create function flow_memo_private.push_tick() returns void
language plpgsql security definer set search_path = '' as $$
declare c flow_memo_private.push_config;
begin
  select * into c from flow_memo_private.push_config;
  if c.function_url is null then return; end if;
  if not exists (
    select 1 from public.push_settings s
    where (s.last_sent_on is null or s.last_sent_on < (now() at time zone s.time_zone)::date)
      and extract(epoch from (now() at time zone s.time_zone)::time) / 60 between s.send_minute and s.send_minute + 180
      and exists (select 1 from public.push_subscriptions p where p.user_id = s.user_id)
  ) then return; end if;
  perform net.http_post(
    url := c.function_url,
    headers := jsonb_build_object('content-type', 'application/json', 'x-cron-token', c.cron_token),
    body := '{"action":"daily"}'::jsonb,
    timeout_milliseconds := 20000);
end $$;

do $$
declare f text;
begin
  foreach f in array array['push_config()', 'push_save_vapid(jsonb)', 'push_claim_due(timestamptz)', 'push_endpoints(uuid)', 'push_forget(text)'] loop
    execute format('revoke execute on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
  execute 'revoke execute on function public.check_time_zone() from public, anon, authenticated';
  execute 'revoke execute on function flow_memo_private.push_tick() from public, anon, authenticated';

  -- 検証用の素の PostgreSQL には定期実行の拡張がないので、使える環境でだけ登録する
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_net;
    create extension if not exists pg_cron;
    perform cron.schedule('flow-memo-daily-theme', '*/5 * * * *', 'select flow_memo_private.push_tick()');
  end if;
end $$;
