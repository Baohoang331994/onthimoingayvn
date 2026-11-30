create table if not exists public.user_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  request_type text not null check (request_type in ('feedback', 'exam_request')),
  law_document_id uuid references public.law_documents(id) on delete set null,
  message text not null check (char_length(btrim(message)) between 10 and 3000),
  status text not null default 'new' check (status in ('new', 'in_review', 'completed', 'rejected')),
  created_at timestamptz not null default now()
);

create index if not exists user_requests_created_at_idx
  on public.user_requests (created_at desc);

create index if not exists user_requests_user_id_idx
  on public.user_requests (user_id);

alter table public.user_requests enable row level security;

grant insert, select on public.user_requests to authenticated;

create policy "Users can submit their own requests"
  on public.user_requests
  for insert
  to authenticated
  with check (auth.uid() = user_id);

create policy "Users can read their own requests"
  on public.user_requests
  for select
  to authenticated
  using (auth.uid() = user_id);
