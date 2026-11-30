create table if not exists public.announcements (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  message text not null,
  target_user_id uuid references auth.users(id) on delete cascade,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create index if not exists announcements_target_created_at_idx
  on public.announcements (target_user_id, created_at desc);

alter table public.announcements enable row level security;

grant select on public.announcements to authenticated;

drop policy if exists "Users can read active announcements" on public.announcements;
create policy "Users can read active announcements"
  on public.announcements
  for select
  to authenticated
  using (
    is_active
    and (target_user_id is null or target_user_id = (select auth.uid()))
  );
