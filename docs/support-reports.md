# Support reports (the 17:00 client report)

<!-- 17:00 is in each project's own timezone since 2026-11-21. -->

A daily client support report per project, built from Jira issues that carry the
project's **external label** (Settings → "External label", default `external`), held for a person to review, and mailed to the client
only after an approver presses **Approve & send**. Nothing reaches a client
without that click: the scheduler builds and notifies, it never sends.

The whole feature is behind the `enableSupportReports` feature flag (default
off), which shows the project's **Support** tab: Tickets, Reports and (for
admins) Settings.

## The moving parts

| Piece | Where |
| --- | --- |
| Tables (settings, per-ticket fields, ownership log, reports) | `support_report_settings`, `support_tickets`, `support_ticket_ownership_events`, `support_reports` in `src/lib/db/schema.ts` |
| Migrations | `drizzle/0099_eager_katie_power.sql` (tables), `drizzle/0100_aromatic_gateway.sql` (raised time, RCA toggle, `external` label default), `drizzle/0101_peaceful_firebrand.sql` (per-project timezone), `drizzle/0104_busy_ogun.sql` (closed-time override, client name, subject template, weekly schedule) |
| Joined row → ticket / report input (effective raised time, RCA toggle) | `src/lib/support/ticket-row.ts` (+ `.test.ts`) |
| Shared types, categories, defaults | `src/lib/support/types.ts` |
| Timezone helpers (calendar day, wall time ↔ instant, labels; DST-aware) | `src/lib/support/tz.ts` (+ `.test.ts`) |
| Office-hours / Salescode-time math | `src/lib/support/time.ts` (+ `.test.ts`) |
| Period windows (FTD, MTD / YTD / custom) | `src/lib/support/windows.ts` (+ `.test.ts`) |
| Tickets → report data (pure) | `src/lib/support/aggregate.ts` (+ `.test.ts`) |
| Report data → email HTML + subject | `src/lib/support/render-email.ts` (+ `.test.ts`) |
| Build / rebuild a day's report (lapses older ones first) | `src/lib/support/build.ts` |
| Whether a project is due (17:00 local) and should get the approver notice (pure) | `src/lib/support/notice.ts` (+ `.test.ts`) |
| Approval rules, env gate, approver check | `src/lib/support/approval.ts` (+ `.test.ts`) |
| Claim → send → mark sent/failed | `src/lib/support/send.ts` |
| Reads/writes and the race-safe claims | `src/lib/support/store.ts` |
| Ticket APIs (list, PATCH fields, ownership log) | `/api/projects/[id]/support/tickets/…` |
| Report APIs (list, build now, preview, rebuild, approve, delivery) | `/api/projects/[id]/support/reports/…` |
| Settings API (GET any user, PUT admin) | `/api/projects/[id]/support/settings` |
| The 17:00 run | `GET|POST /api/cron/support-reports`, registered in `vercel.json` |
| UI | `src/components/support/` (`tickets-table`, `reports-view`, `settings-form`) |

## How a day runs

1. **17:00 local — build.** `vercel.json` registers the cron every 30 minutes
   (`0,30 * * * *`) with `Authorization: Bearer $CRON_SECRET`. Each run picks
   the **enabled** projects whose own timezone reads 17:00–17:29 (exactly one
   run per day lands there for any whole, half- or quarter-hour offset) and,
   for each, using the project's calendar day as the report date:
   - builds today's report (`buildSupportReport`) — an upsert on
     `(project_id, report_date)` that only overwrites a row still
     `awaiting_approval`, so a sent, sending or failed report is left alone;
   - emails the approvers a "report ready for review" notice once per report.
     The cron first claims it with a conditional
     `UPDATE … SET approvers_notified_at = now() WHERE id = $1 AND
     approvers_notified_at IS NULL AND status = 'awaiting_approval'`
     (`markApproversNotified`) and sends only if it won the claim, so
     re-running the cron never re-notifies. The claim is taken only where
     sending is enabled, so UAT never uses up prod's notice. Because the
     notice is claimed before it is sent, a failed notice mail is logged and
     not retried.

   **Every build lapses older reports.** `buildSupportReport` — whether called
   by the cron, **Build now** or **Rebuild** — first marks every report of the
   project dated before the one being built that is still awaiting approval
   or failed as `lapsed`. A report not sent on its day is never sent later,
   and only one day's report is ever approvable. The cron's response reports
   the count as `lapsed`.
2. **Review.** An approver opens **Support → Reports**: the stored report is
   rendered exactly as the client will see it (a sandboxed iframe). Tickets
   still uncategorised are listed with a category picker; categorising them
   and pressing **Rebuild** recomputes the report from live ticket data.
   **Build now** covers the first day or a missed cron. Build now and Rebuild
   never notify approvers; a report built by hand before 17:00 still gets the
   cron's notice (it is rebuilt then, and its notice has not been claimed).
3. **Approve & send.** The confirm dialog lists To, CC and the subject. The
   request carries the `builtAt` of the preview on screen; the server claims
   the row with one conditional `UPDATE … WHERE status IN (awaiting, failed)
   AND built_at = $builtAt RETURNING data`. So:
   - what is sent is exactly what was previewed — a rebuild in between makes
     the claim miss and the approver gets a 409 and a reloaded preview;
   - two approvers (or a double click) produce one send; the other gets 409.
4. **Sent / failed.** The row records who approved, when, the recipients and
   Resend's message id. A failure before Resend accepts the mail marks it
   `failed` with the error; **Retry send** goes through the same guarded claim.
   **Check delivery** asks Resend for the message's `last_event`
   (`delivered`, `bounced`, …) on demand.

Approval is **blocked** (button disabled, reason in a tooltip, and refused by
the server) while sending is disabled in the environment, the report has
lapsed or was already sent, any ticket is uncategorised, or no To recipient is
configured. Approvers are the users listed in Settings (stored as lowercase
emails, which are user ids); admins can always approve.

## The env gate, and why

Sends **and** cron builds happen only where
`SUPPORT_REPORTS_SEND_ENABLED=true`. Anywhere else the cron returns
`{ skipped: "disabled in this environment" }`, approval is blocked with
"Sending is disabled in this environment", and the Reports view says
"Sending is disabled in this environment — preview only". Build now, Rebuild
and the preview still work, so the report can be checked anywhere.

The reason is that **prod and UAT share one database**. Both deployments see
the same settings and the same reports, and both run the same cron; if both
could build and send, a client would get mail from UAT, or twice.
The feature flag can't separate them either — it lives in that same database.
So the switch has to be per deployment: set the variable to `true` on prod
only, and leave it unset on UAT, previews and local machines (for a local
end-to-end test, set it on your machine against a local database).

## Ticket data entered in Flux (user decisions, 2026-11-20)

- **External label.** The Jira label that marks a support ticket defaults to
  `external` (was `support`). The DB field is still `support_label`; only the
  default and the UI copy changed. Existing projects keep the label they saved.
- **Raised time.** `support_tickets.raised_at` (Tickets view → **Raised (zone)**)
  records when the client really raised the ticket, which can be earlier than
  the Jira creation time. The **effective raised time** is
  `raised_at ?? jira_created_at`, and it replaces the Jira creation time
  everywhere: FTD / period / Open bucketing, the SLA response and resolution
  clocks, §3 order, §4 Reported On and Age, and the Tickets view's Salescode
  time. It can't be in the future or after the first response; clearing it
  falls back to the Jira creation time (refused if the first response would
  then be before it). The first response and ownership changes can't be
  earlier than the effective raised time.
- **Closed time (override, 2026-11-25).** `support_tickets.closed_at` (Tickets
  view → **Closed**) overrides the Jira closing time. By default a ticket is
  closed when its Jira status maps to Done/Cancelled, at `jira_issues.completed_at`
  (its latest move into done; else its last update). When the override is set,
  the ticket counts as **closed at that time whatever its Jira status**: Open
  counts, §4, the resolution clock and the Excel's Open/Closed and Resolved
  columns all follow it. It can't be in the future or before the effective
  raised time; clearing it goes back to the Jira closing time.
- **ETA (Flux only, 2026-12-03).** `support_tickets.eta` (Tickets view → **ETA**)
  is the only ETA source for the Tickets view, §4 and the Excel; the Jira
  due/end-date field is no longer used. Unset → "–".
- **RCA shared.** `support_tickets.rca_shared` (Tickets view → **RCA shared**
  switch) is the only source for §1's "RCA Shared" row and §3's new
  "RCA Shared" column. The Jira RCA field is no longer read. Reports stored
  before this change show "–" in that column.
- **§1** no longer has an "ISSUES RECEIVED" header row; "REQUESTS RECEIVED"
  stays.

## All-tickets Excel attachment (user decision, 2026-11-20)

The email carries an Excel workbook of every support ticket raised (effective
raised time, project timezone) from the start of the project up to the report date — open and
closed, all categories, uncategorised included, regardless of the period
setting.

- **Snapshot.** Built with the report (`data.ytdTickets`); Rebuild refreshes
  it. Approve & send generates the workbook from the stored snapshot only, so
  what goes out is what could be downloaded for review. Reports built before
  this change have no snapshot: they send without an attachment, and the
  Reports view says "Rebuild to include the Excel attachment".
- **Sheets.** One per month (project timezone) with tickets ("Jan 2026", "Mar 2026", …),
  oldest raised first; no tickets at all → a single "No tickets" sheet.
- **Columns.** Summary, Category, Priority,
  Open/Closed, Raised / First Response / Resolved (in the project's zone, e.g. "Raised (IST)"), Response and
  Resolution Time (Salescode office hours), Currently With, RCA Shared,
  Users Reported, Users Impacted, ETA.
- **File name.** `Support tickets - {project} - 20 Nov 2026.xlsx`.
- **Review.** Reports view → **Download Excel** (route
  `GET /api/projects/[id]/support/reports/[reportId]/attachment`). The
  Approve dialog lists the attachment name.
- **Failure.** If the workbook can't be generated the send fails cleanly
  (report → `failed`, Retry available); nothing is sent without it.

## Subject, client name and frequency (user decision, 2026-11-25)

Settings → Client report:

- **Frequency.** *Every day* (default) or *Once a week* on a chosen weekday
  (default Friday). The cron builds a project only at 17:00 project time on a
  scheduled day; **Build now** works on any day. A weekly report not approved
  lapses when the next one is built.
- **Client name.** Used for `{client}` and the Excel file name; blank = the
  Flux project name.
- **Email subject.** A template with `{client}`, `{period}` (MTD / YTD /
  custom range), `{date}` ("27 Nov 2026") and `{project}`, in `{}` or `[]`,
  case-insensitive; e.g. `{client}: Ticket Summary {period} | {date}` →
  "Dabur: Ticket Summary MTD | 27 Nov 2026". Default:
  `Issue Report — Daily Update | {client} | {date}` (the original subject). The
  form shows a live preview. The subject is rendered at build time and stored
  on the report (`data.subject`), so a template change applies from the next
  build or Rebuild.

## Per-project timezone (user decision, 2026-11-21)

Each project has a **Timezone** (Settings → Timezone & office hours; column
`support_report_settings.time_zone`, IANA name, default `Asia/Kolkata`). It
drives everything time-related for that project:

- **Report day.** FTD, the MTD / YTD / custom period, Open, §4 Reported On and
  Age, and the attachment's month sheets use calendar days in that zone.
  "Today" for **Build now** is the project's today.
- **Build time.** The cron builds each project at 17:00 in its zone (see
  above). Half-hourly crons need Vercel's Pro plan.
- **Office hours** (e.g. 10:00–19:00 Mon–Fri) are read as wall time in that
  zone, DST included, so they are the client's business hours.
- **Entry and display.** The Raised / First response pickers, the ownership
  dialog, the Tickets and Reports views, and the Excel columns all use that
  zone, labelled with its short name ("IST", "EST", "GMT-3").

The zone is stored on each report (`data.timeZone`) so the Excel attachment
matches the report it was built with; reports built before this change have
none and are treated as IST. Changing a project's timezone affects the next
build or Rebuild; stored ticket times are instants and don't move.

## Ownership, backdating and office hours

Every SLA number counts **Salescode-owned minutes inside office hours**, not
wall-clock time.

- **Ownership.** A ticket starts owned by Salescode at its effective raised
  time (raised time, else Jira creation time).
  The Tickets view records changes (Salescode ↔ Client) in
  `support_ticket_ownership_events`, optionally **backdated**: a change can be
  entered after the fact with the time it really happened, but not before the
  ticket was raised or in the future. Events are never removed — a delete is
  a soft delete that keeps who deleted it, and the history dialog shows both.
- **Counting rules** (`salescodeMinutes` in `time.ts`):
  - events are sorted by time, so entry order doesn't matter;
  - an event at or before the start sets the starting side;
  - events after the end (resolution, first response, or "now") are ignored;
  - a stretch still open at the end stops counting at the end.
- **Office hours** are per project (Settings): start / end in the project's
  timezone (default 10:00–19:00) and working days (default Mon–Fri). Only the overlap of
  Salescode stretches with those hours counts. A ticket raised Friday 18:30 and
  resolved Monday 10:30 counts 60 minutes; one raised and resolved entirely
  outside office hours counts 0.
- **Response** is measured to the first-response time entered on the ticket;
  **resolution** to the Jira resolution (Done/Cancelled). Both are averaged
  per priority and shown against the agreed SLA from Settings. Tickets without
  a priority count as P4, so the P1–P4 columns always add up to All.
- **Days are calendar days in the project's timezone.** "FTD" is the report date there, and the
  period column is MTD, YTD, or from a custom start date — all ending on the
  report date.

## Applying the migration

The tables come from `drizzle/0099_eager_katie_power.sql`; `drizzle/0100_aromatic_gateway.sql`
adds `support_tickets.raised_at`, `support_tickets.rca_shared` (default false) and
sets the `support_report_settings.support_label` default to `external`. They were
generated with `drizzle-kit generate`; `drizzle/0101_peaceful_firebrand.sql` adds
`support_report_settings.time_zone` (default `Asia/Kolkata`). **Never `db:push`.** Applying it is a deploy step for
whoever deploys, against the target database:

```bash
./node_modules/.bin/drizzle-kit migrate
```

Because prod and UAT share one database, it is applied once, for both. Before
running it, check the migration journal against what is already applied:
drizzle only runs a journal entry whose `when` is greater than the newest
`created_at` in `drizzle.__drizzle_migrations`. If `main` and `main-uat` have
diverged and either has applied newer migrations, reconcile the journal `when`
values with the live database (read-only probe of `__drizzle_migrations`
first), as the team does for any migration merge.

After it is applied: turn on `enableSupportReports`, set
`SUPPORT_REPORTS_SEND_ENABLED=true` on prod only, and fill in each project's
Settings (label, To/CC, approvers, SLA, office hours) before enabling its
report.
