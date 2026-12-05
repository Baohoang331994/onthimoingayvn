alter table public.profiles
  add column if not exists is_premium boolean not null default false;

alter table public.law_documents
  add column if not exists premium_only boolean not null default false,
  add column if not exists last_updated_at date,
  add column if not exists new_questions_count integer not null default 0
    check (new_questions_count >= 0),
  add column if not exists update_status text not null default 'stable'
    check (update_status in ('updated', 'updating', 'stable'));

create or replace function public.is_current_user_premium()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select p.is_premium from public.profiles p where p.id = (select auth.uid())),
    false
  );
$$;

revoke all on function public.is_current_user_premium() from public;
grant execute on function public.is_current_user_premium() to anon, authenticated;

create or replace function public.prevent_client_premium_status_change()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user not in ('postgres', 'supabase_admin', 'service_role') then
    if tg_op = 'INSERT' and coalesce(new.is_premium, false) then
      raise exception 'Only administrators can grant Premium status';
    end if;

    if tg_op = 'UPDATE' and new.is_premium is distinct from old.is_premium then
      raise exception 'Only administrators can change Premium status';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists protect_profile_premium_status on public.profiles;
create trigger protect_profile_premium_status
  before insert or update of is_premium on public.profiles
  for each row
  execute function public.prevent_client_premium_status_change();

alter table public.profiles enable row level security;
grant select on public.profiles to authenticated;

drop policy if exists "Users can read their own account tier" on public.profiles;
create policy "Users can read their own account tier"
  on public.profiles
  as permissive
  for select
  to authenticated
  using (id = (select auth.uid()));

drop policy if exists "Account tiers are private to their owner" on public.profiles;
create policy "Account tiers are private to their owner"
  on public.profiles
  as restrictive
  for select
  to public
  using ((select auth.uid()) is not null and id = (select auth.uid()));

alter table public.law_documents enable row level security;
grant select on public.law_documents to authenticated;

drop policy if exists "Authenticated users can view law document metadata" on public.law_documents;
create policy "Authenticated users can view law document metadata"
  on public.law_documents
  as permissive
  for select
  to authenticated
  using (true);

drop policy if exists "Law document metadata requires authentication" on public.law_documents;
create policy "Law document metadata requires authentication"
  on public.law_documents
  as restrictive
  for select
  to public
  using ((select auth.uid()) is not null);

alter table public.questions enable row level security;
grant select on public.questions to authenticated;

drop policy if exists "Authenticated users can view questions" on public.questions;
create policy "Authenticated users can view questions"
  on public.questions
  as permissive
  for select
  to authenticated
  using (true);

drop policy if exists "Premium documents require Premium accounts" on public.questions;
create policy "Premium documents require Premium accounts"
  on public.questions
  as restrictive
  for select
  to public
  using (
    (select auth.uid()) is not null
    and exists (
      select 1
      from public.law_documents d
      where d.id = questions.law_document_id
        and (not d.premium_only or (select public.is_current_user_premium()))
    )
  );

create or replace function public.get_document_question_counts()
returns table (
  law_document_id uuid,
  question_count bigint
)
language sql
stable
security definer
set search_path = ''
as $$
  select d.id, count(q.id)::bigint
  from public.law_documents d
  left join public.questions q on q.law_document_id = d.id
  where auth.uid() is not null
  group by d.id;
$$;

revoke all on function public.get_document_question_counts() from public;
grant execute on function public.get_document_question_counts() to authenticated;

-- Grant Premium only after confirming payment:
-- update public.profiles set is_premium = true where id = '<auth.users id>';
-- Lock a law document:
-- update public.law_documents set premium_only = true where id = '<law document id>';
-- Record a content update:
-- update public.law_documents
-- set last_updated_at = current_date, new_questions_count = 12, update_status = 'updated'
-- where id = '<law document id>';
