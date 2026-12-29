-- flow-memo: 個人用メモの同期。
-- すべての行は user_id で所有者に結び付き、行レベルセキュリティ（RLS）で本人だけが読み書きできる。

create table public.sync_counters (
  user_id uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  seq bigint not null default 0
);

create table public.memos (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  id uuid not null,
  body text not null check (char_length(body) <= 1000000),
  attachment_ids uuid[] not null default '{}',
  created_at timestamptz not null,
  updated_at timestamptz not null,
  pinned_at timestamptz,
  trashed_at timestamptz,
  -- 完全削除の印。本文は空にし、行だけを残して古い端末からの復活を防ぐ
  purged_at timestamptz,
  rev bigint not null,
  seq bigint not null,
  primary key (user_id, id),
  check (purged_at is null or (body = '' and attachment_ids = '{}'))
);
create index memos_seq on public.memos (user_id, seq);

-- 引用。参照元も同じ所有者のメモでなければ登録できない（複合外部キー）
create table public.memo_quotes (
  user_id uuid not null default auth.uid(),
  memo_id uuid not null,
  position int not null,
  source_id uuid,
  excerpt text not null check (char_length(excerpt) <= 1000),
  primary key (user_id, memo_id, position),
  foreign key (user_id, memo_id) references public.memos (user_id, id) on delete cascade,
  foreign key (user_id, source_id) references public.memos (user_id, id) on delete cascade
);
create index memo_quotes_source on public.memo_quotes (user_id, source_id);

create table public.attachments (
  user_id uuid not null default auth.uid(),
  id uuid not null,
  memo_id uuid not null,
  mime text not null check (mime in ('image/png', 'image/jpeg', 'image/webp', 'image/gif')),
  size int not null check (size > 0 and size <= 10485760),
  width int not null,
  height int not null,
  created_at timestamptz not null,
  primary key (user_id, id),
  foreign key (user_id, memo_id) references public.memos (user_id, id) on delete cascade
);
create index attachments_memo on public.attachments (user_id, memo_id);

create table public.memo_versions (
  user_id uuid not null default auth.uid(),
  id uuid not null,
  memo_id uuid not null,
  body text not null check (char_length(body) <= 1000000),
  quotes jsonb not null default '[]',
  attachment_ids uuid[] not null default '{}',
  saved_at timestamptz not null,
  reason text not null check (reason in ('edit', 'conflict', 'restore', 'backup')),
  seq bigint not null,
  primary key (user_id, id),
  foreign key (user_id, memo_id) references public.memos (user_id, id) on delete cascade
);
create index memo_versions_seq on public.memo_versions (user_id, seq);
create index memo_versions_memo on public.memo_versions (user_id, memo_id);

create table public.tag_pins (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  key text not null check (char_length(key) <= 500),
  path text not null check (char_length(path) <= 500),
  pinned boolean not null,
  updated_at timestamptz not null,
  seq bigint not null,
  primary key (user_id, key)
);

-- 処理済みの操作。同じ操作が再送されても、最初の結果を返すだけにする
create table public.applied_ops (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  op_id uuid not null,
  result jsonb not null,
  applied_at timestamptz not null default now(),
  primary key (user_id, op_id)
);

do $$
declare t text;
begin
  foreach t in array array['sync_counters', 'memos', 'memo_quotes', 'attachments', 'memo_versions', 'tag_pins', 'applied_ops'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
    execute format(
      'create policy owner_only on public.%I for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()))', t);
    -- TRUNCATE は RLS の対象外。既定で付く権限も含めて一度すべて外す
    execute format('revoke all on public.%I from anon, authenticated, public', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
  end loop;
end $$;

-- 以下の関数は security invoker（既定）。関数の中でも RLS が効く。

create function public.next_seq() returns bigint
language sql set search_path = '' as $$
  update public.sync_counters set seq = seq + 1 where user_id = auth.uid() returning seq;
$$;

create function public.to_ms(t timestamptz) returns bigint
language sql immutable set search_path = '' as $$
  select round(extract(epoch from t) * 1000)::bigint;
$$;

create function public.from_ms(v jsonb) returns timestamptz
language sql immutable set search_path = '' as $$
  select case when v is null or v = 'null'::jsonb then null
    else timestamptz 'epoch' + ((v #>> '{}')::bigint * interval '1 millisecond') end;
$$;

create function public.memo_json(p_id uuid) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'id', m.id,
    'rev', m.rev,
    'state', jsonb_build_object(
      'body', m.body,
      'quotes', coalesce((
        select jsonb_agg(jsonb_build_object('id', coalesce(q.source_id::text, ''), 'text', q.excerpt) order by q.position)
        from public.memo_quotes q where q.user_id = m.user_id and q.memo_id = m.id), '[]'),
      'attachmentIds', to_jsonb(m.attachment_ids),
      'createdAt', public.to_ms(m.created_at),
      'updatedAt', public.to_ms(m.updated_at),
      'pinnedAt', public.to_ms(m.pinned_at),
      'trashedAt', public.to_ms(m.trashed_at),
      'purgedAt', public.to_ms(m.purged_at)),
    'attachments', coalesce((
      select jsonb_agg(jsonb_build_object('id', a.id, 'memoId', a.memo_id, 'mime', a.mime, 'size', a.size,
        'width', a.width, 'height', a.height, 'createdAt', public.to_ms(a.created_at)))
      from public.attachments a where a.user_id = m.user_id and a.memo_id = m.id), '[]'))
  from public.memos m where m.user_id = auth.uid() and m.id = p_id;
$$;

create function public.push_memo(p_op jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare
  v_id uuid := (p_op ->> 'memoId')::uuid;
  v_state jsonb := p_op -> 'state';
  v_purged timestamptz := public.from_ms(v_state -> 'purgedAt');
  v_rev bigint;
  x jsonb;
begin
  select rev into v_rev from public.memos where user_id = auth.uid() and id = v_id;
  v_rev := coalesce(v_rev, 0);

  -- 編集元の版が最新でなければ書き込まず、現在の内容を返す。統合は端末側で行う
  if v_rev <> coalesce((p_op ->> 'baseRev')::bigint, 0) then
    return jsonb_build_object('status', 'conflict', 'memo', public.memo_json(v_id));
  end if;

  v_rev := v_rev + 1;
  insert into public.memos (id, body, attachment_ids, created_at, updated_at, pinned_at, trashed_at, purged_at, rev, seq)
  values (
    v_id, v_state ->> 'body',
    array(select value::uuid from jsonb_array_elements_text(v_state -> 'attachmentIds')),
    public.from_ms(v_state -> 'createdAt'), public.from_ms(v_state -> 'updatedAt'),
    public.from_ms(v_state -> 'pinnedAt'), public.from_ms(v_state -> 'trashedAt'), v_purged,
    v_rev, public.next_seq())
  on conflict (user_id, id) do update set
    body = excluded.body, attachment_ids = excluded.attachment_ids, updated_at = excluded.updated_at,
    pinned_at = excluded.pinned_at, trashed_at = excluded.trashed_at, purged_at = excluded.purged_at,
    rev = excluded.rev, seq = excluded.seq;

  delete from public.memo_quotes where user_id = auth.uid() and memo_id = v_id;

  if v_purged is not null then
    delete from public.memo_versions where user_id = auth.uid() and memo_id = v_id;
    delete from public.attachments where user_id = auth.uid() and memo_id = v_id;
  else
    insert into public.memo_quotes (memo_id, position, source_id, excerpt)
    select v_id, ord, nullif(q ->> 'id', '')::uuid, q ->> 'text'
    from jsonb_array_elements(v_state -> 'quotes') with ordinality as t (q, ord);

    insert into public.attachments (id, memo_id, mime, size, width, height, created_at)
    select (a ->> 'id')::uuid, v_id, a ->> 'mime', (a ->> 'size')::int, (a ->> 'width')::int, (a ->> 'height')::int, public.from_ms(a -> 'createdAt')
    from jsonb_array_elements(p_op -> 'attachments') as t (a)
    on conflict do nothing;

    for x in select value from jsonb_array_elements(p_op -> 'versions') loop
      insert into public.memo_versions (id, memo_id, body, quotes, attachment_ids, saved_at, reason, seq)
      values (
        (x ->> 'id')::uuid, v_id, x ->> 'body', x -> 'quotes',
        array(select value::uuid from jsonb_array_elements_text(x -> 'attachmentIds')),
        public.from_ms(x -> 'savedAt'), x ->> 'reason', public.next_seq())
      on conflict do nothing;
    end loop;
  end if;

  return jsonb_build_object('status', 'ok', 'rev', v_rev);
end $$;

create function public.push_tag_pin(p_op jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare p jsonb := p_op -> 'pin';
begin
  insert into public.tag_pins as t (key, path, pinned, updated_at, seq)
  values (p ->> 'key', p ->> 'path', (p ->> 'pinned')::boolean, public.from_ms(p -> 'updatedAt'), public.next_seq())
  on conflict (user_id, key) do update set
    path = excluded.path, pinned = excluded.pinned, updated_at = excluded.updated_at, seq = excluded.seq
  where t.updated_at <= excluded.updated_at;
  return jsonb_build_object('status', 'ok', 'rev', 0);
end $$;

-- 端末にたまった操作をまとめて受け取る。1件でも失敗すれば全体を取り消す
create function public.push_ops(p_ops jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare
  v_op jsonb;
  v_result jsonb;
  v_out jsonb := '[]';
begin
  if auth.uid() is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  if jsonb_array_length(p_ops) > 100 then
    raise exception 'too many operations' using errcode = '22023';
  end if;
  -- 利用者ごとに順番に処理する。seq の順とコミットの順がそろい、受信側が変更を取りこぼさない
  insert into public.sync_counters (seq) values (0) on conflict do nothing;
  perform 1 from public.sync_counters where user_id = auth.uid() for update;

  for v_op in select value from jsonb_array_elements(p_ops) loop
    select result into v_result from public.applied_ops where user_id = auth.uid() and op_id = (v_op ->> 'opId')::uuid;
    if not found then
      v_result := case v_op ->> 'kind' when 'memo' then public.push_memo(v_op) when 'tagPin' then public.push_tag_pin(v_op) end;
      if v_result is null then
        raise exception 'unknown operation' using errcode = '22023';
      end if;
      if v_result ->> 'status' = 'ok' then
        insert into public.applied_ops (op_id, result) values ((v_op ->> 'opId')::uuid, v_result);
      end if;
    end if;
    v_out := v_out || jsonb_build_array(v_result);
  end loop;
  return v_out;
end $$;

create function public.pull_changes(p_since bigint, p_limit int) returns jsonb
language plpgsql stable set search_path = '' as $$
declare
  v_limit int := least(greatest(p_limit, 1), 500);
  v_rows jsonb;
  v_count int;
  v_next bigint;
begin
  if auth.uid() is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  with c as (
    (select seq, 'memo' as kind, id::text as ref from public.memos where user_id = auth.uid() and seq > p_since order by seq limit v_limit)
    union all
    (select seq, 'version', id::text from public.memo_versions where user_id = auth.uid() and seq > p_since order by seq limit v_limit)
    union all
    (select seq, 'tagPin', key from public.tag_pins where user_id = auth.uid() and seq > p_since order by seq limit v_limit)
  ), page as (select * from c order by seq limit v_limit)
  select coalesce(jsonb_agg(jsonb_build_object('kind', p.kind, 'data', case p.kind
      when 'memo' then public.memo_json(p.ref::uuid)
      when 'version' then (
        select jsonb_build_object('id', v.id, 'memoId', v.memo_id, 'body', v.body, 'quotes', v.quotes,
          'attachmentIds', to_jsonb(v.attachment_ids), 'savedAt', public.to_ms(v.saved_at), 'reason', v.reason)
        from public.memo_versions v where v.user_id = auth.uid() and v.id = p.ref::uuid)
      else (
        select jsonb_build_object('key', t.key, 'path', t.path, 'pinned', t.pinned, 'updatedAt', public.to_ms(t.updated_at))
        from public.tag_pins t where t.user_id = auth.uid() and t.key = p.ref)
    end) order by p.seq), '[]'), count(*), max(p.seq)
  into v_rows, v_count, v_next from page p;
  return jsonb_build_object('changes', v_rows, 'next', coalesce(v_next, p_since), 'more', v_count = v_limit);
end $$;

do $$
declare f text;
begin
  foreach f in array array['next_seq()', 'to_ms(timestamptz)', 'from_ms(jsonb)', 'memo_json(uuid)', 'push_memo(jsonb)',
    'push_tag_pin(jsonb)', 'push_ops(jsonb)', 'pull_changes(bigint, int)'] loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

-- 画像は非公開バケットに置く。パスは <user_id>/<memo_id>/<attachment_id>
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('attachments', 'attachments', false, 10485760, array['image/png', 'image/jpeg', 'image/webp', 'image/gif'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

create policy "attachments: read own" on storage.objects for select to authenticated
  using (bucket_id = 'attachments' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "attachments: insert own" on storage.objects for insert to authenticated
  with check (bucket_id = 'attachments' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "attachments: update own" on storage.objects for update to authenticated
  using (bucket_id = 'attachments' and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'attachments' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "attachments: delete own" on storage.objects for delete to authenticated
  using (bucket_id = 'attachments' and (storage.foldername(name))[1] = (select auth.uid())::text);
