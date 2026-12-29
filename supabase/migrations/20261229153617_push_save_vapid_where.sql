-- Supabase の API 経由では、WHERE のない UPDATE が拒まれる
create or replace function public.push_save_vapid(p_vapid jsonb) returns jsonb
language sql security definer set search_path = '' as $$
  update flow_memo_private.push_config set vapid = coalesce(vapid, p_vapid) where only_row returning vapid;
$$;
