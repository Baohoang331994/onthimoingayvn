alter table public.exam_sessions
  add column if not exists is_preview boolean not null default false;

create table if not exists public.leaderboard_settings (
  singleton boolean primary key default true check (singleton),
  starts_at timestamptz not null
);

alter table public.leaderboard_settings enable row level security;
revoke all on table public.leaderboard_settings from public, anon, authenticated;

drop function if exists public.get_top_exam_leaderboard();

create or replace function public.get_top_exam_leaderboard()
returns table (
  user_id uuid,
  display_name text,
  is_premium boolean,
  correct_answers numeric,
  wrong_answers numeric,
  skipped_questions numeric,
  exam_attempts bigint
)
language sql
stable
security definer
set search_path = ''
as $$
  with ranking_window as (
    select coalesce(
      (select settings.starts_at from public.leaderboard_settings settings where settings.singleton),
      now() - interval '3 days'
    ) as starts_at
  ),
  recent_sessions as (
    select
      es.user_id,
      es.correct_answers,
      es.wrong_answers,
      es.skipped_questions
    from public.exam_sessions es
    where es.completed_at >= (select ranking_window.starts_at from ranking_window)
      and es.is_preview = false
  ),
  user_totals as (
    select
      rs.user_id,
      sum(coalesce(rs.correct_answers, 0))::numeric as correct_answers,
      sum(coalesce(rs.wrong_answers, 0))::numeric as wrong_answers,
      sum(coalesce(rs.skipped_questions, 0))::numeric as skipped_questions,
      count(*) as exam_attempts
    from recent_sessions rs
    group by rs.user_id
    having sum(
      coalesce(rs.correct_answers, 0)
      + coalesce(rs.wrong_answers, 0)
      + coalesce(rs.skipped_questions, 0)
    ) >= 20
  )
  select
    p.id,
    coalesce(
      nullif(btrim(p.full_name), ''),
      nullif(split_part(p.email, '@', 1), ''),
      'Người học'
    ),
    coalesce(p.is_premium, false),
    ut.correct_answers,
    ut.wrong_answers,
    ut.skipped_questions,
    ut.exam_attempts
  from user_totals ut
  join public.profiles p on p.id = ut.user_id
  where auth.uid() is not null
  order by
    ut.correct_answers desc,
    ut.wrong_answers asc,
    ut.skipped_questions asc,
    ut.exam_attempts desc,
    p.id
  limit 3;
$$;

revoke all on function public.get_top_exam_leaderboard() from public;
grant execute on function public.get_top_exam_leaderboard() to authenticated;

create or replace function public.get_total_exam_attempts()
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select count(*)
  from public.exam_sessions es
  where auth.uid() is not null
    and es.completed_at is not null
    and es.is_preview = false;
$$;

revoke all on function public.get_total_exam_attempts() from public;
grant execute on function public.get_total_exam_attempts() to authenticated;
