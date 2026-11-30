create or replace function public.get_top_exam_leaderboard()
returns table (
  user_id uuid,
  display_name text,
  average_score numeric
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
    avg(es.score)::numeric
  from public.profiles p
  join public.exam_sessions es on es.user_id = p.id
  where auth.uid() is not null
    and es.completed_at is not null
  group by p.id, p.full_name, p.email
  order by avg(es.score) desc, p.id
  limit 3;
$$;

revoke all on function public.get_top_exam_leaderboard() from public;
grant execute on function public.get_top_exam_leaderboard() to authenticated;
