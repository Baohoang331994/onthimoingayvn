This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Premium accounts and law documents

Before deploying the Premium access changes, run `supabase/premium_documents.sql` in the Supabase SQL Editor. New and existing accounts default to Free. After verifying payment, an administrator can set `profiles.is_premium` to `true`; set `law_documents.premium_only` to `true` for documents that require Premium. Document update cards use `last_updated_at`, `new_questions_count`, and `update_status` (`updated`, `updating`, or `stable`).

## Leaderboard and question reports

Run `supabase/leaderboard.sql` in the Supabase SQL Editor to enable the leaderboard. It ranks the top three learners by their total correct answers across completed, non-preview exams from the saved start time (initially the last 3 days). The leaderboard shows each account's Free or Premium tier. Administrators can reset its start time from the admin account section; the new start time is 00:00 Vietnam time on the reset date, and earlier attempts remain in history but no longer count toward the ranking. Rerun this SQL file when updating the leaderboard query or settings table.

Run `supabase/question_reports.sql` in the Supabase SQL Editor to enable reporting incorrect questions. Learners can report the current question during an exam or a wrong answer on the result page; report text is required. Reports include the law, question, selected answer when available, and current expected answer. Row-level security lets each learner submit reports and read only their own.

## Admin dashboard

Run `supabase/leaderboard.sql` before `supabase/admin.sql` if they have not already been applied. Also run `supabase/premium_documents.sql`, `supabase/question_reports.sql`, `supabase/user_requests.sql`, and `supabase/announcements.sql` first if needed. Then run (or rerun after dashboard updates) `supabase/admin.sql` in the Supabase SQL Editor before deploying the matching application changes. The admin dashboard at `/admin` includes today's registrations and exam attempts, daily registration, unique daily logins, study, report, and request charts; rankings of the most-attempted law documents, numbered exams, the 50 learner accounts with the most exam attempts, and the 100 most-correctly and most-incorrectly answered questions; report and request triage; announcements; document access settings and creation; Premium account management; and the question editor with `.xlsx` template, export, add, and update flows. In the account section, administrators can reset the learner leaderboard cutoff to 00:00 Vietnam time for the current day after confirming; past exam history is preserved. Ranking panels can be manually refreshed. The question rankings can be exported with question and document IDs, then updated across documents from Excel without selecting a document. The document manager can set the update date and status shown to learners. The migration backfills numbered exams where historical answers unambiguously identify the exam; other exam rankings start accumulating after the migration is applied. Admin replies to requests create private notifications. The learner can open and mark each notification as read, and the dashboard records when it was viewed.

Login statistics begin after this migration is applied and count each account at most once per UTC day. Premium activation dates are recorded from the time this migration runs. Existing Premium accounts without historical activation data are initialized at migration time; subsequent grants and removals are tracked automatically. The dashboard shows the number of active Premium accounts beyond 30 days and flags them on the account list.

Grant administrator access only from the Supabase SQL Editor after the migration, replacing the email with the intended account:

```sql
update public.profiles
set is_admin = true
where email = 'admin@example.com';
```

The login page routes administrator accounts to `/admin`. The role cannot be granted or changed from the browser; dashboard data and write operations are protected by database policies and admin-only RPC functions.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.
