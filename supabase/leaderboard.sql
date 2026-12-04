alter table public.exam_sessions
  add column if not exists is_preview boolean not null default false;

drop function if exists public.get_top_exam_leaderboard();

create or replace function public.get_top_exam_leaderboard()
returns table (
  user_id uuid,
  display_name text,
  achievement_score numeric
)
language sql
stable
security definer
set search_path = ''
as $$
  with recent_sessions as (
    select
      es.user_id,
      es.correct_answers,
      es.wrong_answers,
      es.skipped_questions
    from public.exam_sessions es
    where es.completed_at >= now() - interval '3 days'
      and es.is_preview = false
  ),
  user_totals as (
    select
      rs.user_id,
      round(sum(
        coalesce(rs.correct_answers, 0)
        + coalesce(rs.wrong_answers, 0)
        + coalesce(rs.skipped_questions, 0)
      )::numeric / 3, 2) as achievement_score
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
    ut.achievement_score
  from user_totals ut
  join public.profiles p on p.id = ut.user_id
  where auth.uid() is not null
  order by ut.achievement_score desc, p.id
  limit 3;
$$;

revoke all on function public.get_top_exam_leaderboard() from public;
grant execute on function public.get_top_exam_leaderboard() to authenticated;
