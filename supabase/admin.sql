alter table public.profiles
  add column if not exists is_admin boolean not null default false,
  add column if not exists premium_activated_at timestamptz;

alter table public.exam_sessions
  add column if not exists is_preview boolean not null default false,
  add column if not exists exam_number integer;

with question_numbers as (
  select
    q.id,
    q.law_document_id,
    row_number() over (partition by q.law_document_id order by q.id) as question_number
  from public.questions q
),
document_question_counts as (
  select q.law_document_id, count(*)::bigint as question_count
  from public.questions q
  group by q.law_document_id
),
unambiguously_numbered_exams as (
  select
    ea.session_id,
    qn.law_document_id,
    case
      when count(*) < 50 then 1
      else (((min(qn.question_number)::integer - 1) / 50) + 1)
    end as exam_number,
    count(*) as answer_count
  from public.exam_answers ea
  join question_numbers qn on qn.id = ea.question_id
  join document_question_counts dqc on dqc.law_document_id = qn.law_document_id
  group by ea.session_id, qn.law_document_id, dqc.question_count
  having count(*) = count(distinct qn.question_number)
    and (
      (
        count(*) = 50
        and mod(min(qn.question_number)::integer - 1, 50) = 0
        and max(qn.question_number) = min(qn.question_number) + 49
      )
      or (
        count(*) < 50
        and count(*) = dqc.question_count
        and min(qn.question_number) = 1
        and max(qn.question_number) = count(*)
      )
    )
)
update public.exam_sessions es
set exam_number = inferred.exam_number
from unambiguously_numbered_exams inferred
where es.id = inferred.session_id
  and es.law_document_id = inferred.law_document_id
  and es.total_questions = inferred.answer_count
  and es.exam_number is null
  and es.is_preview = false;

create index if not exists exam_sessions_exam_number_idx
  on public.exam_sessions (law_document_id, exam_number)
  where exam_number is not null and is_preview = false;

create index if not exists exam_answers_question_correct_idx
  on public.exam_answers (question_id, is_correct);

update public.profiles
set premium_activated_at = now()
where is_premium
  and premium_activated_at is null;

create or replace function public.track_profile_premium_activation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    new.premium_activated_at := case when new.is_premium then coalesce(new.premium_activated_at, now()) else null end;
    return new;
  end if;

  if new.is_premium then
    if not old.is_premium then
      new.premium_activated_at := now();
    else
      new.premium_activated_at := coalesce(old.premium_activated_at, new.premium_activated_at, now());
    end if;
  else
    new.premium_activated_at := null;
  end if;

  return new;
end;
$$;

drop trigger if exists track_profile_premium_activation on public.profiles;
create trigger track_profile_premium_activation
  before insert or update of is_premium on public.profiles
  for each row
  execute function public.track_profile_premium_activation();

create or replace function public.prevent_client_premium_activation_change()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user not in ('postgres', 'supabase_admin', 'service_role')
    and new.premium_activated_at is distinct from old.premium_activated_at then
    raise exception 'Only database administrators can change Premium activation dates';
  end if;

  return new;
end;
$$;

drop trigger if exists protect_profile_premium_activation_date on public.profiles;
create trigger protect_profile_premium_activation_date
  before update of premium_activated_at on public.profiles
  for each row
  execute function public.prevent_client_premium_activation_change();

create table if not exists public.login_events (
  user_id uuid not null references auth.users(id) on delete cascade,
  login_date date not null,
  created_at timestamptz not null default now(),
  primary key (user_id, login_date)
);

create index if not exists login_events_date_idx
  on public.login_events (login_date);

alter table public.login_events enable row level security;
revoke all on table public.login_events from public, anon, authenticated;

create or replace function public.record_current_user_login()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_user_id uuid := (select auth.uid());
begin
  if current_user_id is null then
    raise exception 'Authentication required';
  end if;

  insert into public.login_events (user_id, login_date)
  values (current_user_id, (now() at time zone 'UTC')::date)
  on conflict (user_id, login_date) do nothing;
end;
$$;

revoke all on function public.record_current_user_login() from public;
grant execute on function public.record_current_user_login() to authenticated;

alter table public.question_reports
  add column if not exists status text not null default 'new'
    check (status in ('new', 'in_review', 'resolved', 'dismissed'));

alter table public.announcements
  add column if not exists user_request_id uuid
    references public.user_requests(id) on delete set null,
  add column if not exists question_report_id bigint
    references public.question_reports(id) on delete set null,
  add column if not exists read_at timestamptz;

create index if not exists announcements_user_request_id_idx
  on public.announcements (user_request_id, created_at desc)
  where user_request_id is not null;

create index if not exists announcements_question_report_id_idx
  on public.announcements (question_report_id, created_at desc)
  where question_report_id is not null;

create or replace function public.is_current_user_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select p.is_admin from public.profiles p where p.id = (select auth.uid())),
    false
  );
$$;

revoke all on function public.is_current_user_admin() from public;
grant execute on function public.is_current_user_admin() to authenticated;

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
        and (
          (select public.is_current_user_admin())
          or not d.premium_only
          or (select public.is_current_user_premium())
        )
    )
  );

drop policy if exists "Administrators can read all questions" on public.questions;
create policy "Administrators can read all questions"
  on public.questions
  for select
  to authenticated
  using ((select public.is_current_user_admin()));

create or replace function public.prevent_client_admin_role_change()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user not in ('postgres', 'supabase_admin', 'service_role') then
    if tg_op = 'INSERT' and coalesce(new.is_admin, false) then
      raise exception 'Only database administrators can grant admin access';
    end if;

    if tg_op = 'UPDATE' and new.is_admin is distinct from old.is_admin then
      raise exception 'Only database administrators can change admin access';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists protect_profile_admin_status on public.profiles;
create trigger protect_profile_admin_status
  before insert or update of is_admin on public.profiles
  for each row
  execute function public.prevent_client_admin_role_change();

drop policy if exists "Account tiers are private to their owner" on public.profiles;
create policy "Account tiers are private to their owner"
  on public.profiles
  as restrictive
  for select
  to public
  using (
    (select auth.uid()) is not null
    and (id = (select auth.uid()) or (select public.is_current_user_admin()))
  );

drop policy if exists "Administrators can read all profiles" on public.profiles;
create policy "Administrators can read all profiles"
  on public.profiles
  for select
  to authenticated
  using ((select public.is_current_user_admin()));

drop policy if exists "Administrators can read all question reports" on public.question_reports;
create policy "Administrators can read all question reports"
  on public.question_reports
  for select
  to authenticated
  using ((select public.is_current_user_admin()));

drop policy if exists "Administrators can update question report status" on public.question_reports;
create policy "Administrators can update question report status"
  on public.question_reports
  for update
  to authenticated
  using ((select public.is_current_user_admin()))
  with check ((select public.is_current_user_admin()));
grant update (status) on public.question_reports to authenticated;

drop policy if exists "Administrators can read all user requests" on public.user_requests;
create policy "Administrators can read all user requests"
  on public.user_requests
  for select
  to authenticated
  using ((select public.is_current_user_admin()));

drop policy if exists "Administrators can update user request status" on public.user_requests;
create policy "Administrators can update user request status"
  on public.user_requests
  for update
  to authenticated
  using ((select public.is_current_user_admin()))
  with check ((select public.is_current_user_admin()));
grant update (status) on public.user_requests to authenticated;

drop policy if exists "Administrators can read all announcements" on public.announcements;
create policy "Administrators can read all announcements"
  on public.announcements
  for select
  to authenticated
  using ((select public.is_current_user_admin()));

drop policy if exists "Administrators can create announcements" on public.announcements;
create policy "Administrators can create announcements"
  on public.announcements
  for insert
  to authenticated
  with check ((select public.is_current_user_admin()));

drop policy if exists "Administrators can update announcements" on public.announcements;
create policy "Administrators can update announcements"
  on public.announcements
  for update
  to authenticated
  using ((select public.is_current_user_admin()))
  with check ((select public.is_current_user_admin()));

drop policy if exists "Administrators can delete announcements" on public.announcements;
create policy "Administrators can delete announcements"
  on public.announcements
  for delete
  to authenticated
  using ((select public.is_current_user_admin()));
grant insert, update, delete on public.announcements to authenticated;

drop policy if exists "Administrators can update law document settings" on public.law_documents;
create policy "Administrators can update law document settings"
  on public.law_documents
  for update
  to authenticated
  using ((select public.is_current_user_admin()))
  with check ((select public.is_current_user_admin()));
drop policy if exists "Administrators can insert law documents" on public.law_documents;
create policy "Administrators can insert law documents"
  on public.law_documents
  for insert
  to authenticated
  with check ((select public.is_current_user_admin()));
grant insert (code, title, short_title, premium_only, last_updated_at, update_status)
  on public.law_documents to authenticated;
grant update (premium_only, last_updated_at, new_questions_count, update_status)
  on public.law_documents to authenticated;

create or replace function public.admin_set_user_premium(target_user_id uuid, premium_enabled boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not (select public.is_current_user_admin()) then
    raise exception 'Administrator access required';
  end if;

  update public.profiles
  set is_premium = premium_enabled
  where id = target_user_id;

  if not found then
    raise exception 'User profile not found';
  end if;
end;
$$;

revoke all on function public.admin_set_user_premium(uuid, boolean) from public;
grant execute on function public.admin_set_user_premium(uuid, boolean) to authenticated;

create or replace function public.admin_reset_leaderboard()
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  reset_at timestamptz;
begin
  if not (select public.is_current_user_admin()) then
    raise exception 'Administrator access required';
  end if;

  insert into public.leaderboard_settings as settings (singleton, starts_at)
  values (
    true,
    date_trunc('day', now() at time zone 'Asia/Ho_Chi_Minh') at time zone 'Asia/Ho_Chi_Minh'
  )
  on conflict (singleton)
  do update set starts_at = excluded.starts_at
  returning settings.starts_at into reset_at;

  return reset_at;
end;
$$;

revoke all on function public.admin_reset_leaderboard() from public;
grant execute on function public.admin_reset_leaderboard() to authenticated;

create or replace function public.get_admin_dashboard_stats()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not (select public.is_current_user_admin()) then
    raise exception 'Administrator access required';
  end if;

  return jsonb_build_object(
    'totalUsers', (select count(*) from public.profiles),
    'totalDocuments', (select count(*) from public.law_documents),
    'totalQuestions', (select count(*) from public.questions),
    'totalExamSessions', (select count(*) from public.exam_sessions),
    'premiumOver30Days', (
      select count(*)
      from public.profiles
      where is_premium
        and premium_activated_at < now() - interval '30 days'
    ),
    'totalReports', (select count(*) from public.question_reports),
    'openReports', (select count(*) from public.question_reports where status in ('new', 'in_review')),
    'totalRequests', (select count(*) from public.user_requests),
    'openRequests', (select count(*) from public.user_requests where status in ('new', 'in_review'))
  );
end;
$$;

revoke all on function public.get_admin_dashboard_stats() from public;
grant execute on function public.get_admin_dashboard_stats() to authenticated;

create or replace function public.get_admin_learning_rankings()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not (select public.is_current_user_admin()) then
    raise exception 'Administrator access required';
  end if;

  return jsonb_build_object(
    'popularDocuments', coalesce((
      select jsonb_agg(to_jsonb(r) order by r.count desc, r.title)
      from (
        select
          d.id::text as id,
          coalesce(nullif(btrim(d.short_title), ''), d.title) as title,
          'Văn bản ' || d.code as detail,
          count(*)::bigint as count
        from public.exam_sessions es
        join public.law_documents d on d.id = es.law_document_id
        where es.is_preview = false
        group by d.id, d.code, d.title, d.short_title
        order by count(*) desc, d.code
        limit 20
      ) r
    ), '[]'::jsonb),
    'popularExams', coalesce((
      select jsonb_agg(to_jsonb(r) order by r.count desc, r.title, r.detail)
      from (
        select
          d.id::text || '-' || es.exam_number::text as id,
          'Đề số ' || es.exam_number::text || ' · ' || d.code as title,
          'Thuộc văn bản: ' || coalesce(nullif(btrim(d.short_title), ''), d.title) as detail,
          count(*)::bigint as count
        from public.exam_sessions es
        join public.law_documents d on d.id = es.law_document_id
        where es.is_preview = false
          and es.exam_number is not null
        group by d.id, d.code, d.title, d.short_title, es.exam_number
        order by count(*) desc, d.code, es.exam_number
        limit 50
      ) r
    ), '[]'::jsonb),
    'mostActiveAccounts', coalesce((
      select jsonb_agg(to_jsonb(r) order by r.count desc, r.title)
      from (
        select
          p.id::text as id,
          coalesce(
            nullif(btrim(p.full_name), ''),
            nullif(split_part(p.email, '@', 1), ''),
            'Người học'
          ) as title,
          concat_ws(
            ' · ',
            nullif(btrim(p.email), ''),
            case when p.is_premium then 'Tài khoản Premium' else 'Tài khoản Free' end
          ) as detail,
          count(*)::bigint as count
        from public.exam_sessions es
        join public.profiles p on p.id = es.user_id
        where es.is_preview = false
        group by p.id, p.full_name, p.email, p.is_premium
        order by count(*) desc, title
        limit 50
      ) r
    ), '[]'::jsonb),
    'correctQuestions', coalesce((
      with question_numbers as (
        select
          q.id,
          q.law_document_id,
          q.question_text,
          row_number() over (partition by q.law_document_id order by q.id) as question_number
        from public.questions q
      )
      select jsonb_agg(to_jsonb(r) order by r.count desc, r.title, r.detail)
      from (
        select
          qn.id::text || '-correct' as id,
          'Câu ' || qn.question_number::text as title,
          'Văn bản ' || d.code || ' · ' || coalesce(nullif(btrim(d.short_title), ''), d.title) || ' — ' || qn.question_text as detail,
          count(*)::bigint as count
        from question_numbers qn
        join public.law_documents d on d.id = qn.law_document_id
        join public.exam_answers ea on ea.question_id = qn.id and ea.is_correct = true
        join public.exam_sessions es on es.id = ea.session_id and es.is_preview = false
        group by qn.id, qn.question_number, qn.question_text, d.id, d.code, d.title, d.short_title
        order by count(*) desc, d.code, qn.question_number
        limit 100
      ) r
    ), '[]'::jsonb),
    'incorrectQuestions', coalesce((
      with question_numbers as (
        select
          q.id,
          q.law_document_id,
          q.question_text,
          row_number() over (partition by q.law_document_id order by q.id) as question_number
        from public.questions q
      )
      select jsonb_agg(to_jsonb(r) order by r.count desc, r.title, r.detail)
      from (
        select
          qn.id::text || '-incorrect' as id,
          'Câu ' || qn.question_number::text as title,
          'Văn bản ' || d.code || ' · ' || coalesce(nullif(btrim(d.short_title), ''), d.title) || ' — ' || qn.question_text as detail,
          count(*)::bigint as count
        from question_numbers qn
        join public.law_documents d on d.id = qn.law_document_id
        join public.exam_answers ea on ea.question_id = qn.id
          and ea.is_correct = false
          and ea.selected_answer is not null
        join public.exam_sessions es on es.id = ea.session_id and es.is_preview = false
        group by qn.id, qn.question_number, qn.question_text, d.id, d.code, d.title, d.short_title
        order by count(*) desc, d.code, qn.question_number
        limit 100
      ) r
    ), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.get_admin_learning_rankings() from public;
grant execute on function public.get_admin_learning_rankings() to authenticated;

drop function if exists public.get_admin_daily_activity();
create or replace function public.get_admin_daily_activity()
returns table (
  activity_date date,
  registrations bigint,
  daily_logins bigint,
  study_sessions bigint,
  reports bigint,
  requests bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not (select public.is_current_user_admin()) then
    raise exception 'Administrator access required';
  end if;

  return query
  with days as (
    select (current_date - day_offset)::date as activity_date
    from generate_series(13, 0, -1) as offsets(day_offset)
  )
  select
    days.activity_date,
    (
      select count(*)
      from auth.users u
      where u.created_at >= (days.activity_date::timestamp at time zone 'UTC')
        and u.created_at < ((days.activity_date + 1)::timestamp at time zone 'UTC')
    ),
    (
      select count(*)
      from public.login_events le
      where le.login_date = days.activity_date
    ),
    (
      select count(*)
      from public.exam_sessions es
      where es.started_at >= (days.activity_date::timestamp at time zone 'UTC')
        and es.started_at < ((days.activity_date + 1)::timestamp at time zone 'UTC')
    ),
    (
      select count(*)
      from public.question_reports qr
      where qr.created_at >= (days.activity_date::timestamp at time zone 'UTC')
        and qr.created_at < ((days.activity_date + 1)::timestamp at time zone 'UTC')
    ),
    (
      select count(*)
      from public.user_requests ur
      where ur.created_at >= (days.activity_date::timestamp at time zone 'UTC')
        and ur.created_at < ((days.activity_date + 1)::timestamp at time zone 'UTC')
    )
  from days
  order by days.activity_date;
end;
$$;

revoke all on function public.get_admin_daily_activity() from public;
grant execute on function public.get_admin_daily_activity() to authenticated;

create or replace function public.admin_import_questions(
  target_document_id uuid,
  import_mode text,
  question_rows jsonb
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  submitted_count integer;
  unique_id_count integer;
  affected_count integer;
begin
  if not (select public.is_current_user_admin()) then
    raise exception 'Administrator access required';
  end if;

  if import_mode is null or import_mode not in ('add', 'update') then
    raise exception 'Import mode must be add or update';
  end if;

  if question_rows is null or jsonb_typeof(question_rows) <> 'array' then
    raise exception 'Question data must be a JSON array';
  end if;

  submitted_count := jsonb_array_length(question_rows);
  if submitted_count < 1 or submitted_count > 500 then
    raise exception 'Import must contain between 1 and 500 questions';
  end if;

  if exists (
    select 1
    from jsonb_to_recordset(question_rows) as item(
      question_text text,
      option_a text,
      option_b text,
      option_c text,
      option_d text,
      correct_answer text
    )
    where nullif(btrim(item.question_text), '') is null
      or nullif(btrim(item.option_a), '') is null
      or nullif(btrim(item.option_b), '') is null
      or nullif(btrim(item.option_c), '') is null
      or nullif(btrim(item.option_d), '') is null
      or upper(btrim(item.correct_answer)) is null
      or upper(btrim(item.correct_answer)) not in ('A', 'B', 'C', 'D')
  ) then
    raise exception 'Every question must include text, four options, and a valid correct answer';
  end if;

  if import_mode = 'add' then
    if exists (
      select 1
      from jsonb_to_recordset(question_rows) as item(question_id bigint)
      where item.question_id is not null
    ) then
      raise exception 'Question IDs are not accepted when adding questions';
    end if;

    insert into public.questions (
      law_document_id,
      question_text,
      option_a,
      option_b,
      option_c,
      option_d,
      correct_answer,
      explanation
    )
    select
      target_document_id,
      btrim(item.question_text),
      btrim(item.option_a),
      btrim(item.option_b),
      btrim(item.option_c),
      btrim(item.option_d),
      upper(btrim(item.correct_answer)),
      nullif(btrim(item.explanation), '')
    from jsonb_to_recordset(question_rows) as item(
      question_text text,
      option_a text,
      option_b text,
      option_c text,
      option_d text,
      correct_answer text,
      explanation text
    );

    get diagnostics affected_count = row_count;
    update public.law_documents
    set
      last_updated_at = current_date,
      new_questions_count = new_questions_count + affected_count,
      update_status = 'updated'
    where id = target_document_id;
    return affected_count;
  end if;

  select count(*), count(distinct item.question_id)
  into submitted_count, unique_id_count
  from jsonb_to_recordset(question_rows) as item(
    question_id bigint,
    question_text text,
    option_a text,
    option_b text,
    option_c text,
    option_d text,
    correct_answer text,
    explanation text
  );

  if unique_id_count <> submitted_count or exists (
    select 1
    from jsonb_to_recordset(question_rows) as item(question_id bigint)
    where item.question_id is null or item.question_id < 1
  ) then
    raise exception 'Update rows must contain unique valid question IDs';
  end if;

  update public.questions q
  set
    question_text = btrim(item.question_text),
    option_a = btrim(item.option_a),
    option_b = btrim(item.option_b),
    option_c = btrim(item.option_c),
    option_d = btrim(item.option_d),
    correct_answer = upper(btrim(item.correct_answer)),
    explanation = nullif(btrim(item.explanation), '')
  from jsonb_to_recordset(question_rows) as item(
    question_id bigint,
    question_text text,
    option_a text,
    option_b text,
    option_c text,
    option_d text,
    correct_answer text,
    explanation text
  )
  where q.id = item.question_id
    and q.law_document_id = target_document_id;

  get diagnostics affected_count = row_count;
  if affected_count <> submitted_count then
    raise exception 'Every question ID must belong to the selected document';
  end if;

  update public.law_documents
  set
    last_updated_at = current_date,
    update_status = 'updated'
  where id = target_document_id;

  return affected_count;
end;
$$;

revoke all on function public.admin_import_questions(uuid, text, jsonb) from public;
grant execute on function public.admin_import_questions(uuid, text, jsonb) to authenticated;

create or replace function public.admin_update_questions_by_id(question_rows jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  submitted_count integer;
  unique_id_count integer;
  affected_count integer;
begin
  if not (select public.is_current_user_admin()) then
    raise exception 'Administrator access required';
  end if;

  if question_rows is null or jsonb_typeof(question_rows) <> 'array' then
    raise exception 'Question data must be a JSON array';
  end if;

  submitted_count := jsonb_array_length(question_rows);
  if submitted_count < 1 or submitted_count > 500 then
    raise exception 'Update must contain between 1 and 500 questions';
  end if;

  if exists (
    select 1
    from jsonb_to_recordset(question_rows) as item(
      question_text text,
      option_a text,
      option_b text,
      option_c text,
      option_d text,
      correct_answer text
    )
    where nullif(btrim(item.question_text), '') is null
      or nullif(btrim(item.option_a), '') is null
      or nullif(btrim(item.option_b), '') is null
      or nullif(btrim(item.option_c), '') is null
      or nullif(btrim(item.option_d), '') is null
      or nullif(btrim(item.correct_answer), '') is null
      or upper(btrim(item.correct_answer)) not in ('A', 'B', 'C', 'D')
  ) then
    raise exception 'Every question must include text, four options, and a valid correct answer';
  end if;

  select count(*), count(distinct item.question_id)
  into submitted_count, unique_id_count
  from jsonb_to_recordset(question_rows) as item(
    question_id bigint,
    law_document_id uuid
  );

  if unique_id_count <> submitted_count or exists (
    select 1
    from jsonb_to_recordset(question_rows) as item(
      question_id bigint,
      law_document_id uuid
    )
    where item.question_id is null
      or item.question_id < 1
      or item.law_document_id is null
  ) then
    raise exception 'Update rows must contain unique question IDs and valid document IDs';
  end if;

  update public.questions q
  set
    question_text = btrim(item.question_text),
    option_a = btrim(item.option_a),
    option_b = btrim(item.option_b),
    option_c = btrim(item.option_c),
    option_d = btrim(item.option_d),
    correct_answer = upper(btrim(item.correct_answer)),
    explanation = nullif(btrim(item.explanation), '')
  from jsonb_to_recordset(question_rows) as item(
    question_id bigint,
    law_document_id uuid,
    question_text text,
    option_a text,
    option_b text,
    option_c text,
    option_d text,
    correct_answer text,
    explanation text
  )
  where q.id = item.question_id
    and q.law_document_id = item.law_document_id;

  get diagnostics affected_count = row_count;
  if affected_count <> submitted_count then
    raise exception 'Every question ID must belong to the supplied document ID';
  end if;

  update public.law_documents d
  set
    last_updated_at = current_date,
    update_status = 'updated'
  where d.id in (
    select distinct item.law_document_id
    from jsonb_to_recordset(question_rows) as item(law_document_id uuid)
  );

  return affected_count;
end;
$$;

revoke all on function public.admin_update_questions_by_id(jsonb) from public;
grant execute on function public.admin_update_questions_by_id(jsonb) to authenticated;

create or replace function public.admin_reply_to_user_request(target_request_id uuid, reply_message text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  request_user_id uuid;
  new_announcement_id uuid;
  cleaned_reply text := btrim(reply_message);
begin
  if not (select public.is_current_user_admin()) then
    raise exception 'Administrator access required';
  end if;

  if cleaned_reply is null or char_length(cleaned_reply) not between 1 and 3000 then
    raise exception 'Reply must contain between 1 and 3000 characters';
  end if;

  select ur.user_id
  into request_user_id
  from public.user_requests ur
  where ur.id = target_request_id;

  if request_user_id is null then
    raise exception 'User request not found';
  end if;

  insert into public.announcements (title, message, target_user_id, user_request_id)
  values ('Phản hồi yêu cầu của bạn', cleaned_reply, request_user_id, target_request_id)
  returning id into new_announcement_id;

  update public.user_requests
  set status = 'completed'
  where id = target_request_id;

  return new_announcement_id;
end;
$$;

revoke all on function public.admin_reply_to_user_request(uuid, text) from public;
grant execute on function public.admin_reply_to_user_request(uuid, text) to authenticated;

create or replace function public.mark_private_announcement_read(target_announcement_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Authentication required';
  end if;

  update public.announcements
  set read_at = coalesce(read_at, now())
  where id = target_announcement_id
    and target_user_id = (select auth.uid())
    and is_active;

  if not found then
    raise exception 'Private announcement not found or unavailable';
  end if;
end;
$$;

revoke all on function public.mark_private_announcement_read(uuid) from public;
grant execute on function public.mark_private_announcement_read(uuid) to authenticated;

notify pgrst, 'reload schema';
