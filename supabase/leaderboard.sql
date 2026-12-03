alter table public.exam_sessions
  add column if not exists is_preview boolean not null default false;

drop function if exists public.get_top_exam_leaderboard();

create or replace function public.get_top_exam_leaderboard()
returns table (
  user_id uuid,
  display_name text,
  average_score numeric,
  best_score numeric,
  exam_count bigint,
  document_count bigint
)
language sql
stable
security definer
set search_path = ''
as $$
  with recent_sessions as (
    select es.user_id, es.law_document_id, es.score
    from public.exam_sessions es
    where es.completed_at >= now() - interval '5 days'
      and es.is_preview = false
      and es.law_document_id is not null
  ),
  best_per_document as (
    select rs.user_id, rs.law_document_id, max(rs.score) as best_score
    from recent_sessions rs
    group by rs.user_id, rs.law_document_id
  ),
  user_scores as (
    select
      bpd.user_id,
      avg(bpd.best_score)::numeric as average_score,
      max(bpd.best_score)::numeric as best_score,
      count(*)::bigint as document_count
    from best_per_document bpd
    group by bpd.user_id
    having count(*) >= 3
  ),
  attempt_counts as (
    select rs.user_id, count(*)::bigint as exam_count
    from recent_sessions rs
    group by rs.user_id
  )
  select
    p.id,
    coalesce(
      nullif(btrim(p.full_name), ''),
      nullif(split_part(p.email, '@', 1), ''),
      'Người học'
    ),
    us.average_score,
    us.best_score,
    ac.exam_count,
    us.document_count
  from user_scores us
  join public.profiles p on p.id = us.user_id
  join attempt_counts ac on ac.user_id = us.user_id
  where auth.uid() is not null
  order by us.average_score desc, us.document_count desc, us.best_score desc, p.id
  limit 3;
$$;

revoke all on function public.get_top_exam_leaderboard() from public;
grant execute on function public.get_top_exam_leaderboard() to authenticated;
