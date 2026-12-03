alter table public.exam_sessions
  add column if not exists is_preview boolean not null default false;

drop function if exists public.get_top_exam_leaderboard();

create or replace function public.get_top_exam_leaderboard()
returns table (
  user_id uuid,
  display_name text,
  average_score numeric,
  best_score numeric,
  exam_count bigint
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    p.id,
    coalesce(
      nullif(btrim(p.full_name), ''),
      nullif(split_part(p.email, '@', 1), ''),
      'Người học'
    ),
    avg(es.score)::numeric,
    max(es.score)::numeric,
    count(*)::bigint
  from public.profiles p
  join public.exam_sessions es on es.user_id = p.id
  where auth.uid() is not null
    and es.completed_at is not null
    and es.is_preview = false
  group by p.id, p.full_name, p.email
  order by
    avg(es.score) desc,
    max(es.score) desc,
    count(*) desc,
    p.id
  limit 3;
$$;

revoke all on function public.get_top_exam_leaderboard() from public;
grant execute on function public.get_top_exam_leaderboard() to authenticated;
