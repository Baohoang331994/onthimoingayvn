alter table public.exam_sessions
  add column if not exists is_preview boolean not null default false;

drop function if exists public.get_top_exam_leaderboard();

create or replace function public.get_top_exam_leaderboard()
returns table (
  user_id uuid,
  display_name text,
  correct_answers bigint
)
language sql
stable
security definer
set search_path = ''
as $$
  with recent_sessions as (
    select es.user_id, es.correct_answers
    from public.exam_sessions es
    where es.completed_at >= now() - interval '3 days'
      and es.is_preview = false
  ),
  user_totals as (
    select
      rs.user_id,
      sum(rs.correct_answers)::bigint as correct_answers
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
    ut.correct_answers,
  from user_totals ut
  join public.profiles p on p.id = ut.user_id
  where auth.uid() is not null
  order by ut.correct_answers desc, p.id
  limit 3;
$$;

revoke all on function public.get_top_exam_leaderboard() from public;
grant execute on function public.get_top_exam_leaderboard() to authenticated;
