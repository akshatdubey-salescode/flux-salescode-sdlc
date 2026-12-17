import type { RoundScope } from "@/lib/test-cases/scope";
import type { ReleaseNotesContent } from "@/lib/release-notes/model";
import type { SlaTargets, SupportReportData } from "@/lib/support/types";
import {
  pgTable,
  text,
  timestamp,
  pgEnum,
  uuid,
  boolean,
  uniqueIndex,
  index,
  jsonb,
  integer,
  numeric,
  doublePrecision,
  date,
  primaryKey,
  customType,
  check,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { DELAY_CATEGORY_VALUES } from "../delay-tracker/categories";
import { DELIVERY_STATUS_VALUES } from "../deliveries/status";
import {
  MAX_BRANCH_REPOS,
  MAX_COMMENT_EDIT_CHARS,
  MAX_EVENT_DETAIL_DB_BYTES,
  MAX_INPUTS_BYTES,
  MAX_RECORD_REFS_PER_ITEM,
  MAX_REFRESH_ERROR_CHARS,
  MAX_SUMMARY_BYTES,
  MAX_SNAPSHOT_BYTES,
  MAX_WARNINGS_PER_ITEM,
  MOVEMENT_ENVIRONMENT_VALUES,
  MOVEMENT_READINESS_VALUES,
  MOVEMENT_RESULT_VALUES,
  MOVEMENT_SLOT_VALUES,
  MOVEMENT_SNAPSHOT_REASON_VALUES,
  MOVEMENT_STATUS_VALUES,
} from "../movement/values";
import { SCHEDULE_FREQUENCY_VALUES } from "../scheduled-processes/types";
import {
  TC_CATEGORY_VALUES,
  TC_COMMENT_KIND_VALUES,
  TC_FILE_KIND_VALUES,
  TC_POLARITY_VALUES,
  TC_PRIORITY_VALUES,
  TC_RESULT_VALUES,
  TC_REVIEWER_STATE_VALUES,
  TC_ROUND_STATUS_VALUES,
  TC_SIGNOFF_ROLE_VALUES,
  TC_SEVERITY_VALUES,
  TC_SOURCE_VALUES,
} from "../test-cases/values";
import { SUPPORT_CATEGORIES } from "../support/types";

// ---------------------------------------------------------------------------
// Enums
// ---------------------------------------------------------------------------

export const userRoleEnum = pgEnum("user_role", [
  "USER",
  "ADMIN",
  "SUPERUSER",
]);

export const canonicalStatusEnum = pgEnum("canonical_status", [
  "BACKLOG",
  "TODO",
  "IN_PROGRESS",
  "IN_REVIEW",
  "IN_QA",
  "DONE",
  "CANCELLED",
]);

// "What's New" release notes. INFO appears only in the notification bell;
// ALERT additionally pops up as a modal the first time a user sees it.
export const releaseNoteTypeEnum = pgEnum("release_note_type", [
  "INFO",
  "ALERT",
]);

// ---------------------------------------------------------------------------
// Users
// ---------------------------------------------------------------------------

export const users = pgTable("users", {
  id: text("id").primaryKey(), // user email (primary key)
  email: text("email").notNull().unique(),
  role: userRoleEnum("role").notNull().default("USER"),
  // Resolved once via Jira /user/search?query={email}. Survives Atlassian
  // privacy settings that hide emailAddress on issue payloads — we link by
  // accountId instead. null = not yet attempted/resolved.
  jiraAccountId: text("jira_account_id"),
  // Grants delivery-tracker management (create/add/remove) to a USER who
  // isn't an ADMIN — orthogonal to the role hierarchy, not another tier of
  // it, so it lives as its own flag rather than a new `role` value. Granted
  // via the Superuser "Delivery Managers" tool.
  canManageDeliveries: boolean("can_manage_deliveries").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

// ---------------------------------------------------------------------------
// Jira Projects — one row per onboarded Jira project
// ---------------------------------------------------------------------------

export const jiraProjects = pgTable(
  "jira_projects",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    jiraBaseUrl: text("jira_base_url").notNull(), // https://org.atlassian.net
    jiraProjectKey: text("jira_project_key").notNull(), // SC, DEV, etc.
    jiraEmail: text("jira_email").notNull(),
    jiraApiToken: text("jira_api_token").notNull(), // TODO: encrypt at rest
    webhookSecret: text("webhook_secret").notNull(), // random hex; included in webhook URL
    isActive: boolean("is_active").notNull().default(true),
    // Freshdesk company ID this project's Client Issue Tracking is scoped to.
    // null = Freshdesk integration disabled for the project; set = enabled.
    freshdeskCompanyId: text("freshdesk_company_id"),
    headerImageUrl: text("header_image_url"),
    headerColor: text("header_color"),
    lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }),
    // Auto-discovered Jira custom field IDs for multi-user assignee pickers.
    // A project may use more than one (e.g. both an "Assignee" and a "Multiple
    // Assignee" people field); every match feeds additional_assignee_emails.
    // null = not yet attempted, [] = attempted and none found, [...] = found.
    multiAssigneeFieldIds: text("multi_assignee_field_ids").array(),
    // Auto-discovered Jira custom field IDs for end date / start date.
    // null = not yet attempted, [] = attempted and not found, [...] = found.
    endDateFieldIds: text("end_date_field_ids").array(),
    startDateFieldIds: text("start_date_field_ids").array(),
    // Auto-discovered Jira custom field IDs for the "Actual start" / "Actual
    // end" datetime fields (distinct from the planned start/due date fields
    // above). When populated these are the preferred source for the developer
    // work-window used by the performance-review MTTR / sprint-commitment
    // metrics; the changelog-derived dev_started_at / dev_completed_at on the
    // issue are the fallback. Same null/[]/[...] semantics as above.
    actualStartFieldIds: text("actual_start_field_ids").array(),
    actualEndFieldIds: text("actual_end_field_ids").array(),
    // Auto-discovered Jira custom field IDs for task complexity (1–5 scale) and
    // the "Issue Owner" user-picker field. Both feed the performance-review
    // rating engine. Same null/[]/[...] semantics as above.
    complexityFieldIds: text("complexity_field_ids").array(),
    issueOwnerFieldIds: text("issue_owner_field_ids").array(),
    // Auto-discovered Jira custom field IDs for the "Dev Owner" user-picker.
    // Performance-review task credit goes to the Dev Owner when set, falling
    // back to the issue Assignee. Like Issue Owner, the site has several distinct
    // fields all named "Dev Owner", so this is disambiguated to the one each
    // project actually populates. Same null/[]/[...] semantics as above.
    devOwnerFieldIds: text("dev_owner_field_ids").array(),
    // Auto-discovered Jira custom field IDs for the "QA Assignee" user-picker,
    // shown as its own column in Project Tracking next to Assignee. Same
    // disambiguation as Issue Owner/Dev Owner (several distinct fields across
    // the site share this name) and the same null/[]/[...] semantics.
    qaAssigneeFieldIds: text("qa_assignee_field_ids").array(),
    // Auto-discovered Jira custom field IDs for the "Environment" dropdown
    // (e.g. Prod/Demo/UAT) that feeds the bug-summary env column. The system
    // `environment` field is an unreliable fallback — most projects record it
    // in this custom select instead. Same null/[]/[...] semantics as above.
    environmentFieldIds: text("environment_field_ids").array(),
    // Auto-discovered Jira custom field IDs for the "RCA" (Root Cause
    // Analysis) field — bug-only, feeds the Bug Board's RCA given/not-given
    // indicator. Contains-matched by name (see discoverProjectFields), not
    // exact-equals, since sites vary ("RCA", "RCA Notes", "Bug RCA", etc).
    // Same null/[]/[...] semantics as above.
    rcaFieldIds: text("rca_field_ids").array(),
    createdBy: text("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("jira_projects_base_url_key_idx").on(t.jiraBaseUrl, t.jiraProjectKey),
  ]
);

// ---------------------------------------------------------------------------
// Project Status Mappings — maps raw Jira statuses to canonical buckets
// ---------------------------------------------------------------------------

export const projectStatusMappings = pgTable(
  "project_status_mappings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => jiraProjects.id, { onDelete: "cascade" }),
    rawStatus: text("raw_status").notNull(),
    canonicalStatus: canonicalStatusEnum("canonical_status").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("project_status_mappings_project_raw_idx").on(
      t.projectId,
      t.rawStatus
    ),
    index("project_status_mappings_project_idx").on(t.projectId),
  ]
);

// ---------------------------------------------------------------------------
// Jira Issues — synced mirror of Jira issues
// ---------------------------------------------------------------------------

export const jiraIssues = pgTable(
  "jira_issues",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => jiraProjects.id, { onDelete: "cascade" }),
    jiraId: text("jira_id").notNull(), // Jira's internal numeric ID
    jiraKey: text("jira_key").notNull(), // e.g. SC-123
    summary: text("summary").notNull(),
    description: text("description"), // Atlassian Document Format as JSON string
    status: text("status").notNull(),
    // Jira's status-category NAME, verbatim from their API — NOT the fixed
    // 3-value enum it looks like. Different Jira sites/instances label the
    // same green "done" bucket differently (this org alone has both "Done"
    // and "Complete" in the wild). Never compare this directly for "is done"
    // — use isDoneOrCancelled() (bug-summary.ts), which prefers the curated
    // projectStatusMappings row and only falls back to this name.
    statusCategory: text("status_category"),
    issueType: text("issue_type").notNull(),
    priority: text("priority"),
    assigneeAccountId: text("assignee_account_id"),
    assigneeEmail: text("assignee_email"),
    assigneeName: text("assignee_name"),
    reporterAccountId: text("reporter_account_id"),
    reporterEmail: text("reporter_email"),
    reporterName: text("reporter_name"),
    labels: text("labels")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    // Emails of additional assignees from the multi-user picker custom field.
    additionalAssigneeEmails: text("additional_assignee_emails")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    // Stores story points, sprint info, actual start/end, epic link, and any
    // other custom fields without requiring schema migrations.
    customFields: jsonb("custom_fields")
      .$type<Record<string, unknown>>()
      .default({}),
    jiraCreatedAt: timestamp("jira_created_at", { withTimezone: true }),
    jiraUpdatedAt: timestamp("jira_updated_at", { withTimezone: true }),
    // Status-history rollup — derived from the Jira changelog at sync time so
    // we don't persist the per-transition log. Powers throughput, cycle-time,
    // flow-efficiency, velocity, and SLA analytics.
    // Most recent transition from a non-DONE to a DONE canonical status. NULL
    // until the issue is first completed; survives reopen, only advances on a
    // fresh non-DONE→DONE transition.
    completedAt: timestamp("completed_at", { withTimezone: true }),
    // Developer work-window endpoints, changelog-derived (PDF §5). These bound
    // the time the issue was actively being worked, so the performance-review
    // MTTR / sprint-commitment metrics don't blame the developer for the days a
    // ticket sits unassigned in the backlog or waiting in QA after handoff.
    //   dev_started_at  — first transition INTO a canonical IN_PROGRESS status.
    //   dev_completed_at — first transition INTO a canonical IN_QA or DONE
    //                      status at/after dev_started_at (i.e. dev hands the
    //                      ticket off). Distinct from completed_at, which is the
    //                      DONE transition only. Both NULL until they occur.
    devStartedAt: timestamp("dev_started_at", { withTimezone: true }),
    devCompletedAt: timestamp("dev_completed_at", { withTimezone: true }),
    // When the issue entered its current status. Drives SLA time-in-condition.
    currentStatusSince: timestamp("current_status_since", { withTimezone: true }),
    // When the current assignee took ownership — most recent assignee change
    // landing on them, or issue creation if assigned at creation and never
    // reassigned. NULL when unassigned. Powers the "assigned ≥24h ago" filter
    // on the unplanned-assignees view so freshly-assigned work isn't penalized.
    assigneeSince: timestamp("assignee_since", { withTimezone: true }),
    // Finalized seconds spent per raw status (open current segment excluded).
    timeInStatus: jsonb("time_in_status")
      .$type<Record<string, number>>()
      .notNull()
      .default({}),
    syncedAt: timestamp("synced_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("jira_issues_project_jira_id_idx").on(t.projectId, t.jiraId),
    index("jira_issues_completed_at_idx").on(t.completedAt),
    index("jira_issues_jira_key_idx").on(t.jiraKey),
    index("jira_issues_status_idx").on(t.status),
    index("jira_issues_assignee_email_idx").on(t.assigneeEmail),
    index("jira_issues_reporter_email_idx").on(t.reporterEmail),
    // Expression indexes: assignee_email/reporter_email are stored exactly as
    // Jira returns them (mixed case, see sync.ts's assigneeEmailResolved), so
    // any lower(...)-wrapped equality lookup (case-insensitive email joins,
    // e.g. the Keka-directory people search) can't use the plain indexes
    // above — confirmed via EXPLAIN ANALYZE that without this, such a lookup
    // falls back to a full sequential scan every time.
    index("jira_issues_assignee_email_lower_idx").on(sql`lower(${t.assigneeEmail})`),
    index("jira_issues_reporter_email_lower_idx").on(sql`lower(${t.reporterEmail})`),
    index("jira_issues_additional_assignees_gin_idx").using("gin", t.additionalAssigneeEmails),
    index("jira_issues_project_updated_idx").on(
      t.projectId,
      t.jiraUpdatedAt
    ),
  ]
);

// ---------------------------------------------------------------------------
// Jira Assignee Changes — per-event log of assignee transitions, parsed from
// the changelog at sync time. Unlike the status rollup, this detail can't be
// rolled up: detecting "who removed themselves" requires the individual events.
// Powers the self-deassigners view (Top developers reassigning work off
// themselves).
// ---------------------------------------------------------------------------

export const jiraAssigneeToKindEnum = pgEnum("jira_assignee_to_kind", [
  "unassigned",
  "reporter",
  "other",
]);

export const jiraAssigneeChanges = pgTable(
  "jira_assignee_changes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    issueId: uuid("issue_id")
      .notNull()
      .references(() => jiraIssues.id, { onDelete: "cascade" }),
    projectId: uuid("project_id")
      .notNull()
      .references(() => jiraProjects.id, { onDelete: "cascade" }),
    // Jira changelog history id — stable per transition, used for idempotent
    // re-sync (the full changelog is re-parsed on every sync).
    changelogHistoryId: text("changelog_history_id").notNull(),
    changedAt: timestamp("changed_at", { withTimezone: true }).notNull(),
    // Who made the change.
    authorAccountId: text("author_account_id"),
    authorEmail: text("author_email"),
    authorName: text("author_name"),
    // Previous assignee (the person work moved off of).
    fromAccountId: text("from_account_id"),
    fromEmail: text("from_email"),
    fromName: text("from_name"),
    // New assignee (null when unassigned).
    toAccountId: text("to_account_id"),
    toEmail: text("to_email"),
    toName: text("to_name"),
    // Author removed themselves as assignee (author === previous assignee).
    isSelfRemoval: boolean("is_self_removal").notNull().default(false),
    toKind: jiraAssigneeToKindEnum("to_kind").notNull().default("other"),
  },
  (t) => [
    uniqueIndex("jira_assignee_changes_issue_history_idx").on(
      t.issueId,
      t.changelogHistoryId
    ),
    index("jira_assignee_changes_self_removal_idx").on(
      t.isSelfRemoval,
      t.changedAt
    ),
    index("jira_assignee_changes_author_idx").on(
      t.authorAccountId,
      t.changedAt
    ),
    index("jira_assignee_changes_project_idx").on(t.projectId),
  ]
);

// ---------------------------------------------------------------------------
// SLA condition types — stored as JSONB in sla_rules.conditions
// ---------------------------------------------------------------------------

export type SlaConditionField = "status" | "status_category" | "issue_type" | "priority" | "environment" | "created_at";
export type SlaConditionOperator =
  | "equals"
  | "not_equals"
  | "in"
  | "on_or_after"
  | "on_or_before"
  | "on_date";

export type SlaCondition = {
  field: SlaConditionField;
  operator: SlaConditionOperator;
  /**
   * For "in", comma-separated values. For the "created_at" field's
   * on_or_after/on_or_before/on_date operators, a single "YYYY-MM-DD"
   * calendar date. Otherwise the raw field value to compare against.
   */
  value: string;
};

export type SlaConditionGroup = {
  operator: "AND";
  conditions: SlaCondition[];
};

/** Top-level condition tree: OR of AND-groups */
export type SlaConditionTree = {
  operator: "OR";
  groups: SlaConditionGroup[];
};

// ---------------------------------------------------------------------------
// SLA Rules — project-level time-bound rules (Iteration 4)
// ---------------------------------------------------------------------------

export const slaRules = pgTable("sla_rules", {
  id: uuid("id").primaryKey().defaultRandom(),
  projectId: uuid("project_id")
    .notNull()
    .references(() => jiraProjects.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  description: text("description"),
  // Compound AND/OR condition tree. OR of AND-groups.
  conditions: jsonb("conditions").$type<SlaConditionTree>().notNull(),
  thresholdHours: numeric("threshold_hours", { precision: 10, scale: 2 }).notNull(),
  // Tier-2 escalation fires at thresholdHours * escalationMultiplier. Was a
  // hardcoded 2x; now configurable per rule, still defaulting to 2.
  escalationMultiplier: numeric("escalation_multiplier", { precision: 10, scale: 2 })
    .notNull()
    .default("2"),
  notifyAssignee: boolean("notify_assignee").notNull().default(true),
  notifyReporter: boolean("notify_reporter").notNull().default(false),
  additionalEmails: text("additional_emails")
    .array()
    .notNull()
    .default(sql`'{}'::text[]`),
  isActive: boolean("is_active").notNull().default(true),
  createdBy: text("created_by")
    .notNull()
    .references(() => users.id),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

// ---------------------------------------------------------------------------
// SLA Violations — one active row per rule/issue breach (Iteration 4)
// ---------------------------------------------------------------------------

export const slaViolations = pgTable(
  "sla_violations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    ruleId: uuid("rule_id")
      .notNull()
      .references(() => slaRules.id, { onDelete: "cascade" }),
    issueId: uuid("issue_id")
      .notNull()
      .references(() => jiraIssues.id, { onDelete: "cascade" }),
    // When the issue entered the monitored condition
    enteredConditionAt: timestamp("entered_condition_at", {
      withTimezone: true,
    }).notNull(),
    violatedAt: timestamp("violated_at", { withTimezone: true }).notNull(),
    // Snapshot of threshold at time of violation (rule may change later)
    thresholdHoursSnapshot: numeric("threshold_hours_snapshot", {
      precision: 10,
      scale: 2,
    }).notNull(),
    actualHours: numeric("actual_hours", { precision: 10, scale: 2 }).notNull(),
    notificationSentAt: timestamp("notification_sent_at", {
      withTimezone: true,
    }),
    notificationStatus: text("notification_status").default("pending"), // pending | sent | failed
    // Set when a tier-2 escalation email is sent (2× threshold)
    escalationNotifiedAt: timestamp("escalation_notified_at", {
      withTimezone: true,
    }),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    resolvedReason: text("resolved_reason"), // status_changed | manual_dismiss
    syncedAt: timestamp("synced_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    // Only one active (unresolved) violation per rule/issue pair
    uniqueIndex("sla_violations_active_idx")
      .on(t.ruleId, t.issueId)
      .where(sql`resolved_at IS NULL`),
    index("sla_violations_rule_idx").on(t.ruleId),
    index("sla_violations_issue_idx").on(t.issueId),
  ]
);

// ---------------------------------------------------------------------------
// Email Notifications — audit log for SLA emails (Iteration 4)
// ---------------------------------------------------------------------------

export const emailNotifications = pgTable("email_notifications", {
  id: uuid("id").primaryKey().defaultRandom(),
  slaViolationId: uuid("sla_violation_id")
    .notNull()
    .references(() => slaViolations.id, { onDelete: "cascade" }),
  recipientEmail: text("recipient_email").notNull(),
  subject: text("subject").notNull(),
  sentAt: timestamp("sent_at", { withTimezone: true }),
  status: text("status").notNull().default("sent"), // sent | failed
  errorMessage: text("error_message"),
});

// ---------------------------------------------------------------------------
// Project Stakeholders — pre-defined notification recipients per project
// ---------------------------------------------------------------------------

export const projectStakeholders = pgTable(
  "project_stakeholders",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => jiraProjects.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    email: text("email").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("project_stakeholders_project_email_idx").on(
      t.projectId,
      t.email
    ),
    index("project_stakeholders_project_idx").on(t.projectId),
  ]
);

// ---------------------------------------------------------------------------
// Jira Sync Jobs — tracks async background sync operations
// ---------------------------------------------------------------------------

export const jiraSyncJobs = pgTable(
  "jira_sync_jobs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => jiraProjects.id, { onDelete: "cascade" }),
    // pending | running | completed | failed
    status: text("status").notNull().default("pending"),
    // Set after the first page returns — null until then
    totalIssues: integer("total_issues"),
    syncedCount: integer("synced_count").notNull().default(0),
    errorCount: integer("error_count").notNull().default(0),
    errorMessages: text("error_messages")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    startedAt: timestamp("started_at", { withTimezone: true }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("jira_sync_jobs_project_idx").on(t.projectId),
    index("jira_sync_jobs_status_idx").on(t.status),
  ]
);

// ---------------------------------------------------------------------------
// User Integrations — per-user OAuth tokens for external services
// ---------------------------------------------------------------------------

export const userIntegrations = pgTable(
  "user_integrations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    // e.g. "atlassian"
    provider: text("provider").notNull(),
    // OAuth access token — encrypted at rest
    accessToken: text("access_token").notNull(),
    // OAuth refresh token — encrypted at rest; nullable for providers that
    // don't issue refresh tokens
    refreshToken: text("refresh_token"),
    // When the access token expires (UTC). NULL = no expiry info.
    tokenExpiresAt: timestamp("token_expires_at", { withTimezone: true }),
    // Provider-specific identity fields (Atlassian account ID + email)
    atlassianAccountId: text("atlassian_account_id"),
    atlassianEmail: text("atlassian_email"),
    // Atlassian cloud instance ID — needed to build the correct API URL:
    // https://api.atlassian.com/ex/jira/{cloudId}/rest/api/3/...
    atlassianCloudId: text("atlassian_cloud_id"),
    // Google identity (for provider='google')
    googleEmail: text("google_email"),
    // Google Calendar incremental sync token. NULL = next sync is a full
    // window pull; set to nextSyncToken after a successful sync. Reset to
    // NULL on 410 GONE to trigger a fresh full sync.
    googleSyncToken: text("google_sync_token"),
    googleLastSyncedAt: timestamp("google_last_synced_at", { withTimezone: true }),
    // When we last did a *full window* pull (as opposed to an incremental
    // syncToken sync). Incremental sync never delivers future occurrences of
    // recurring series that nobody edits, so they fall past the forward
    // horizon over time. We periodically re-run a full pull to re-materialize
    // the window. NULL = never full-synced → next sync is a full pull.
    googleFullSyncedAt: timestamp("google_full_synced_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("user_integrations_user_provider_idx").on(t.userId, t.provider),
    index("user_integrations_user_idx").on(t.userId),
  ]
);

// ---------------------------------------------------------------------------
// Calendar Events — synced mirror of Google Calendar events, per attendee user.
// One row per (user, event-instance). Recurring events are expanded
// (singleEvents=true at fetch time) so each occurrence is its own row.
// ---------------------------------------------------------------------------

export const calendarEvents = pgTable(
  "calendar_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    // Google's per-calendar event id (stable per occurrence with singleEvents=true)
    googleEventId: text("google_event_id").notNull(),
    // Stable across calendars for the same meeting — lets us dedupe later
    // ("how many distinct meetings did the team have?") without changing schema.
    iCalUid: text("ical_uid"),
    summary: text("summary"),
    // Google event visibility: "default" | "public" | "private" | "confidential".
    // Treat private/confidential as busy-only (don't show summary to managers).
    visibility: text("visibility"),
    status: text("status"), // confirmed | tentative | cancelled
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
    isAllDay: boolean("is_all_day").notNull().default(false),
    organizerEmail: text("organizer_email"),
    // Attendee emails (lowercased). Lets the UI render "meeting with A, B, C"
    // and lets future dedup find overlapping meeting rows.
    attendeeEmails: text("attendee_emails")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    htmlLink: text("html_link"),
    syncedAt: timestamp("synced_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("calendar_events_user_event_idx").on(t.userId, t.googleEventId),
    index("calendar_events_user_starts_idx").on(t.userId, t.startsAt),
    index("calendar_events_ical_uid_idx").on(t.iCalUid),
  ]
);

// ---------------------------------------------------------------------------
// Requirements — AI-generated requirements built by Business Analysts
// ---------------------------------------------------------------------------

export const requirements = pgTable(
  "requirements",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    // Platform project this requirement targets (mandatory)
    jiraProjectId: uuid("jira_project_id")
      .notNull()
      .references(() => jiraProjects.id, { onDelete: "restrict" }),
    // GitHub repo full name, e.g. "salescode-ai/schemes-service"
    githubRepoName: text("github_repo_name").notNull(),
    title: text("title").notNull(),
    description: text("description").notNull(),
    acceptanceCriteria: text("acceptance_criteria"),
    priority: text("priority", {
      enum: ["low", "medium", "high", "critical"],
    })
      .notNull()
      .default("medium"),
    status: text("status", { enum: ["draft", "published"] })
      .notNull()
      .default("draft"),
    // Set once the requirement has been published to Jira, e.g. "SC-123"
    jiraIssueKey: text("jira_issue_key"),
    // Citations and synthesis from charjan stored for audit/reference
    charjanContext: jsonb("charjan_context").$type<{
      answer: string;
      citations: { id: string; title: string; snippet: string; relevance_score: number }[];
    }>(),
    createdBy: text("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("requirements_project_idx").on(t.jiraProjectId),
    index("requirements_repo_idx").on(t.githubRepoName),
    index("requirements_created_by_idx").on(t.createdBy),
    index("requirements_status_idx").on(t.status),
  ]
);

// ---------------------------------------------------------------------------
// Observer Boards — manager-defined boards for watching specific developers
// ---------------------------------------------------------------------------

export const observerBoards = pgTable("observer_boards", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  description: text("description"),
  managerName: text("manager_name"),
  managerEmail: text("manager_email"),
  stalenessThresholdDays: integer("staleness_threshold_days").notNull().default(5),
  createdBy: text("created_by")
    .notNull()
    .references(() => users.id),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  // Set only on boards created by a Keka bulk-provision run; NULL for every
  // hand-made board. Rollback deletes strictly by this id, so manual boards
  // (NULL) can never be touched. See observerBoardProvisionRuns.
  provisionRunId: uuid("provision_run_id").references(
    () => observerBoardProvisionRuns.id,
    { onDelete: "set null" }
  ),
});

export const observerBoardMembers = pgTable(
  "observer_board_members",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    boardId: uuid("board_id")
      .notNull()
      .references(() => observerBoards.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    email: text("email").notNull(),
    jiraAccountId: text("jira_account_id"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("observer_board_members_board_email_idx").on(t.boardId, t.email),
    index("observer_board_members_board_idx").on(t.boardId),
  ]
);

// One row per Keka bulk-provision run (superuser → /superuser/provision-teams).
// Records provenance so a run can be rolled back precisely: deleting the run's
// boards via observer_boards.provision_run_id (cascade removes their members)
// and nothing else. Purely additive — its existence never affects manual boards.
export const observerBoardProvisionRuns = pgTable("observer_board_provision_runs", {
  id: uuid("id").primaryKey().defaultRandom(),
  triggeredBy: text("triggered_by")
    .notNull()
    .references(() => users.id),
  source: text("source").notNull().default("keka_direct_reports"),
  status: text("status", { enum: ["active", "rolled_back"] })
    .notNull()
    .default("active"),
  boardsCreated: integer("boards_created").notNull().default(0),
  membersCreated: integer("members_created").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  rolledBackAt: timestamp("rolled_back_at", { withTimezone: true }),
});

// ---------------------------------------------------------------------------
// Feature Requests — submitted by org members to propose new product features
// ---------------------------------------------------------------------------

export const featureRequests = pgTable(
  "feature_requests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    title: text("title").notNull(),
    description: text("description").notNull(),
    useCaseProblem: text("use_case_problem"),
    priority: text("priority", { enum: ["low", "medium", "high"] })
      .notNull()
      .default("medium"),
    submittedBy: text("submitted_by")
      .notNull()
      .references(() => users.id),
    submittedByEmail: text("submitted_by_email").notNull(),
    submittedByName: text("submitted_by_name"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("feature_requests_submitted_by_idx").on(t.submittedBy),
    index("feature_requests_priority_idx").on(t.priority),
    index("feature_requests_created_at_idx").on(t.createdAt),
  ]
);

// ---------------------------------------------------------------------------
// Freshdesk Tickets — synced mirror of Freshdesk support tickets
// ---------------------------------------------------------------------------

export const freshdeskTickets = pgTable(
  "freshdesk_tickets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    // Flux project this ticket belongs to (used to scope the dashboard)
    projectId: uuid("project_id")
      .notNull()
      .references(() => jiraProjects.id, { onDelete: "cascade" }),
    // Freshdesk ticket number (plain integer, e.g. 1042)
    fdTicketId: integer("fd_ticket_id").notNull(),
    subject: text("subject").notNull(),
    // Plain-text ticket body (Freshdesk `description_text`). Nullable because the
    // automation-rule webhook only includes it when configured to send it.
    description: text("description"),
    // Freshdesk numeric status: 2=Open 3=Pending 4=Resolved 5=Closed
    fdStatus: integer("fd_status").notNull(),
    fdStatusLabel: text("fd_status_label").notNull(),
    // Freshdesk numeric priority: 1=Low 2=Medium 3=High 4=Urgent
    fdPriority: integer("fd_priority").notNull(),
    fdPriorityLabel: text("fd_priority_label").notNull(),
    ticketType: text("ticket_type"),
    requesterName: text("requester_name"),
    requesterEmail: text("requester_email"),
    fdCompanyId: text("fd_company_id"),
    fdCompanyName: text("fd_company_name"),
    dueBy: timestamp("due_by", { withTimezone: true }),
    frDueBy: timestamp("fr_due_by", { withTimezone: true }),
    isEscalated: boolean("is_escalated").notNull().default(false),
    frEscalated: boolean("fr_escalated").notNull().default(false),
    // Linked Jira issue — populated when customfield_11699 on the Jira issue
    // matches this ticket's fdTicketId
    linkedJiraIssueId: uuid("linked_jira_issue_id").references(
      () => jiraIssues.id,
      { onDelete: "set null" }
    ),
    linkedJiraKey: text("linked_jira_key"),
    linkedJiraStatus: text("linked_jira_status"),
    linkedJiraAssigneeName: text("linked_jira_assignee_name"),
    fdCreatedAt: timestamp("fd_created_at", { withTimezone: true }),
    fdUpdatedAt: timestamp("fd_updated_at", { withTimezone: true }),
    syncedAt: timestamp("synced_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("freshdesk_tickets_project_fd_id_idx").on(
      t.projectId,
      t.fdTicketId
    ),
    index("freshdesk_tickets_project_idx").on(t.projectId),
    index("freshdesk_tickets_status_idx").on(t.fdStatus),
    index("freshdesk_tickets_linked_jira_idx").on(t.linkedJiraIssueId),
  ]
);

// ---------------------------------------------------------------------------
// Feature Flags — runtime toggles for gating features without deploys
// ---------------------------------------------------------------------------

export const featureFlags = pgTable("feature_flags", {
  key: text("key").primaryKey(),
  value: jsonb("value").notNull(),
  description: text("description"),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

// ---------------------------------------------------------------------------
// GitHub Orgs — the organisations we mirror repos from. Each carries its own
// fine-grained PAT (encrypted at rest, like jira_projects.jira_api_token),
// since a fine-grained PAT is scoped to a single org. Managed via the superuser
// page; the sync iterates every active org using its own token.
// ---------------------------------------------------------------------------

export const githubOrgs = pgTable("github_orgs", {
  id: uuid("id").primaryKey().defaultRandom(),
  // The org login, e.g. "salescode-ai".
  login: text("login").notNull().unique(),
  // How this org's token is obtained:
  //  'pat' = apiToken is a long-lived fine-grained PAT, tied to whoever
  //          generated it (see apiToken below).
  //  'app' = appInstallationId identifies this org's GitHub App installation;
  //          the token is a short-lived installation access token minted on
  //          demand via app-auth.ts (see githubAppCredentials). Org-level,
  //          not tied to any one person's account.
  authMode: text("auth_mode").notNull().default("pat"),
  // Fine-grained PAT with Contents + Metadata read on the org's repos.
  // Encrypted at rest; decrypt() before use. Only set when authMode='pat'.
  apiToken: text("api_token"),
  // This org's GitHub App installation id (from installing the shared App in
  // githubAppCredentials on this org). Only set when authMode='app'.
  appInstallationId: text("app_installation_id"),
  // How this org's repos are discovered:
  //  'auto'   = list the whole org via GET /orgs/{org}/repos (needs an org-wide
  //             PAT, or an App installation with "All repositories" access).
  //             Repos are mirrored and pruned automatically.
  //  'manual' = the PAT can only read specific repos (e.g. a personal PAT with
  //             partial access to an org you have no org PAT for). Repos aren't
  //             auto-listed or pruned — a superuser registers them by full name
  //             and the sync refreshes each one individually via GET /repos.
  discoveryMode: text("discovery_mode").notNull().default("auto"),
  isActive: boolean("is_active").notNull().default(true),
  lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }),
  // Superuser who added the org; null for the seeded legacy org.
  createdBy: text("created_by").references(() => users.id),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

// A single shared GitHub App's credentials — installed across every org that
// runs authMode='app' (see githubOrgs.appInstallationId). Expected to hold
// exactly one row; kept as its own table rather than columns on githubOrgs
// since the App itself is one entity shared by many org installations, not
// per-org data.
export const githubAppCredentials = pgTable("github_app_credentials", {
  id: uuid("id").primaryKey().defaultRandom(),
  appId: text("app_id").notNull(),
  // PEM private key, encrypted at rest; decrypt() before use.
  privateKey: text("private_key").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

// ---------------------------------------------------------------------------
// GitHub Repos — synced mirror of each org's repositories. Scopes the LOC
// metric and lets a superuser untrack noisy repos (archived, vendored mirrors)
// so they're excluded from stats collection and the dashboard.
// ---------------------------------------------------------------------------

export const githubRepos = pgTable(
  "github_repos",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    // The org this repo belongs to. Drives per-org sync/prune and which PAT to
    // use. Nullable only for legacy rows pre-multi-org; backfilled by the seed.
    orgId: uuid("org_id").references(() => githubOrgs.id, { onDelete: "cascade" }),
    // GitHub's stable numeric repo id — the natural key for upsert.
    githubRepoId: integer("github_repo_id").notNull(),
    name: text("name").notNull(), // e.g. "schemes-service"
    fullName: text("full_name").notNull(), // e.g. "salescode-ai/schemes-service"
    // The branch contributor-stats aggregates over. Informational here.
    defaultBranch: text("default_branch"),
    // Extra branches (beyond the default) to fold into this repo's LOC, set
    // per-repo by a superuser. GitHub's contributor-stats API only ever reports
    // the default branch, so any repo with a non-empty list is forced onto the
    // git collector (stats_mode='git'), which runs `git log` over the union of
    // {default, ...extraBranches} — commits shared across branches are deduped
    // by SHA, so nothing is double-counted. Empty = default branch only.
    extraBranches: text("extra_branches")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    isPrivate: boolean("is_private").notNull().default(false),
    language: text("language"),
    // false = excluded from stats sync and the dashboard.
    isTracked: boolean("is_tracked").notNull().default(true),
    // How this repo's line stats are sourced: 'api' = GitHub contributor-stats
    // (fast, default); 'git' = computed locally via `git log --numstat` because
    // GitHub disables line stats for repos past ~10k commits. 'git' repos are
    // owned by the git collector and skipped by the API/cron path.
    statsMode: text("stats_mode").notNull().default("api"),
    pushedAt: timestamp("pushed_at", { withTimezone: true }),
    // When contributor stats were last successfully pulled for this repo.
    statsSyncedAt: timestamp("stats_synced_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("github_repos_github_repo_id_idx").on(t.githubRepoId),
    index("github_repos_tracked_idx").on(t.isTracked),
    index("github_repos_org_idx").on(t.orgId),
  ]
);

// ---------------------------------------------------------------------------
// GitHub Accounts — identity bridge from a GitHub login to an app user.
// Contributor stats are attributed by GitHub account, not commit email, so we
// need this mapping to roll LOC up per person. Auto-resolved by email where
// possible (resolved_via = 'email_auto'); the rest are mapped by a superuser
// (resolved_via = 'manual'). Bot accounts (e.g. dependabot[bot]) are flagged
// and excluded from the dashboard.
// ---------------------------------------------------------------------------

export const githubAccounts = pgTable(
  "github_accounts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    githubLogin: text("github_login").notNull(),
    githubUserId: integer("github_user_id"),
    displayName: text("display_name"),
    avatarUrl: text("avatar_url"),
    // The app user this GitHub account belongs to. null = not yet resolved.
    userId: text("user_id").references(() => users.id, { onDelete: "set null" }),
    // How userId was set: 'email_auto' | 'manual'. null while unresolved.
    resolvedVia: text("resolved_via"),
    isBot: boolean("is_bot").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("github_accounts_login_idx").on(t.githubLogin),
    index("github_accounts_user_idx").on(t.userId),
  ]
);

// ---------------------------------------------------------------------------
// GitHub Contributor Stats — the granular LOC store, one row per
// (repo, login, week). Sourced from GET /repos/{o}/{r}/stats/contributors,
// whose weekly buckets (UTC, Sunday-aligned) carry additions/deletions/commits
// on the default branch. Net LOC = additions − deletions. GitHub recomputes the
// full history on each call, so the upsert overwrites a/d/c outright.
// ---------------------------------------------------------------------------

export const githubContributorStats = pgTable(
  "github_contributor_stats",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    repoId: uuid("repo_id")
      .notNull()
      .references(() => githubRepos.id, { onDelete: "cascade" }),
    githubLogin: text("github_login").notNull(),
    weekStart: timestamp("week_start", { withTimezone: true }).notNull(),
    additions: integer("additions").notNull().default(0),
    deletions: integer("deletions").notNull().default(0),
    commits: integer("commits").notNull().default(0),
    syncedAt: timestamp("synced_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("github_contributor_stats_repo_login_week_idx").on(
      t.repoId,
      t.githubLogin,
      t.weekStart
    ),
    index("github_contributor_stats_week_idx").on(t.weekStart),
    index("github_contributor_stats_login_idx").on(t.githubLogin),
  ]
);

// ---------------------------------------------------------------------------
// GitHub Sync Jobs — tracks async background sync operations (org-wide, so no
// project scope, unlike jira_sync_jobs). Powers the superuser progress UI.
// ---------------------------------------------------------------------------

export const githubSyncJobs = pgTable(
  "github_sync_jobs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    // pending | running | completed | failed
    status: text("status").notNull().default("pending"),
    // Set after the repo list returns — null until then.
    totalRepos: integer("total_repos"),
    syncedRepos: integer("synced_repos").notNull().default(0),
    statsRowsUpserted: integer("stats_rows_upserted").notNull().default(0),
    accountsResolved: integer("accounts_resolved").notNull().default(0),
    errorCount: integer("error_count").notNull().default(0),
    errorMessages: text("error_messages")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    startedAt: timestamp("started_at", { withTimezone: true }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("github_sync_jobs_status_idx").on(t.status)]
);

// ---------------------------------------------------------------------------
// GitHub Pull Requests — one row per (repo, PR number). List-endpoint fields
// (title, branch, author, dates) are cheap and always upserted; additions/
// deletions require fetching the PR's changed-file diffs (to strip whole-line
// comments — see comment-lines.ts), so they're fetched only for PRs that
// already pass the cheap Jira-key/author/quarter filters in loc-sync (see
// statsFetchedAt) — keeps GitHub API cost proportional to real matches, not
// total PR volume.
// ---------------------------------------------------------------------------

export const githubPullRequests = pgTable(
  "github_pull_requests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    repoId: uuid("repo_id")
      .notNull()
      .references(() => githubRepos.id, { onDelete: "cascade" }),
    number: integer("number").notNull(),
    title: text("title").notNull(),
    headRef: text("head_ref").notNull(), // branch name
    authorLogin: text("author_login"),
    state: text("state").notNull(), // open | closed
    createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
    mergedAt: timestamp("merged_at", { withTimezone: true }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull(),
    // Code-only (whole-line comments excluded) when statsMethod = "code_only";
    // GitHub's raw diff counts (comments included) for any file whose patch
    // wasn't available to classify (binary / too-large diff).
    additions: integer("additions"),
    deletions: integer("deletions"),
    // Set once the diff-stats fetch has run, so a re-sync doesn't re-fetch
    // stats for a PR already priced out. Distinct from "raw" so a row fetched
    // before comment-exclusion shipped is correctly treated as stale and
    // refetched, rather than silently reused under different semantics.
    statsMethod: text("stats_method"), // "code_only" | null (not yet fetched, or fetched pre-comment-exclusion)
    statsFetchedAt: timestamp("stats_fetched_at", { withTimezone: true }),
    syncedAt: timestamp("synced_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("github_pull_requests_repo_number_idx").on(t.repoId, t.number),
    index("github_pull_requests_updated_idx").on(t.updatedAt),
    index("github_pull_requests_author_idx").on(t.authorLogin),
  ]
);

// ---------------------------------------------------------------------------
// Jira Issue LOC — precomputed, cached lines-of-code total per (Jira key,
// quarter), summed across every qualifying PR (same assignee as the issue,
// Jira key found case-insensitively in the PR title or branch, and either the
// PR's created or merged date falls inside the quarter). Written only by
// loc-sync's periodic/manual job — the scorecard build reads this table, it
// never recomputes LOC itself.
// ---------------------------------------------------------------------------

export const jiraIssueLoc = pgTable(
  "jira_issue_loc",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    jiraKey: text("jira_key").notNull(), // upper-cased, e.g. "SC-123"
    quarterKey: text("quarter_key").notNull(),
    totalAdditions: integer("total_additions").notNull().default(0),
    totalDeletions: integer("total_deletions").notNull().default(0),
    prCount: integer("pr_count").notNull().default(0),
    prNumbers: integer("pr_numbers")
      .array()
      .notNull()
      .default(sql`'{}'::integer[]`),
    // Whoever actually authored the matched PR(s) — Dev Owner if any of them
    // wrote one, else Assignee (see resolvePrCredit in loc-sync.ts). Read by
    // resolveTaskOwnerEmail as harder evidence than the raw Dev Owner/Assignee
    // fields, since this is confirmed by a real PR rather than just a Jira
    // field that can go stale after a handoff. Null when no PR matched.
    creditedEmail: text("credited_email"),
    computedAt: timestamp("computed_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("jira_issue_loc_key_quarter_idx").on(t.jiraKey, t.quarterKey),
    index("jira_issue_loc_quarter_idx").on(t.quarterKey),
  ]
);

// ---------------------------------------------------------------------------
// Loc Sync Jobs — tracks a single loc-sync run (manual trigger only, no
// cron), one quarter at a time. Mirrors github_sync_jobs' shape; rateLimited
// marks a run that stopped early because GitHub's remaining quota dropped
// below the safety floor, so the next manual trigger picks up the rest.
// ---------------------------------------------------------------------------

export const locSyncJobs = pgTable(
  "loc_sync_jobs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    quarterKey: text("quarter_key").notNull(),
    // pending | running | completed | failed
    status: text("status").notNull().default("pending"),
    totalRepos: integer("total_repos"),
    syncedRepos: integer("synced_repos").notNull().default(0),
    prsScanned: integer("prs_scanned").notNull().default(0),
    matchesFound: integer("matches_found").notNull().default(0),
    rateLimited: boolean("rate_limited").notNull().default(false),
    errorCount: integer("error_count").notNull().default(0),
    errorMessages: text("error_messages")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    startedAt: timestamp("started_at", { withTimezone: true }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("loc_sync_jobs_status_idx").on(t.status),
    index("loc_sync_jobs_quarter_idx").on(t.quarterKey),
  ]
);

// ---------------------------------------------------------------------------
// Keka Employees — synced mirror of the Keka HR employee directory. One row per
// employee (keyed by Keka's stable GUID). `userId` bridges to an app user by
// work email (resolved_via='email_auto'), mirroring github_accounts. The
// reporting manager is captured by Keka id + email (`manager_keka_id` /
// `manager_email`) so the chain resolves even before the manager's own row is
// processed. `raw` keeps the full Keka payload so new columns can be backfilled
// without re-fetching (Keka's token endpoint is heavily rate-limited).
// ---------------------------------------------------------------------------

export const kekaEmployees = pgTable(
  "keka_employees",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    // Keka's stable employee GUID — the natural upsert key.
    kekaEmployeeId: text("keka_employee_id").notNull(),
    employeeNumber: text("employee_number"),
    displayName: text("display_name"),
    firstName: text("first_name"),
    lastName: text("last_name"),
    // Work email, lowercased — the bridge to app users and the manager link.
    email: text("email"),
    jobTitle: text("job_title"),
    // Keka has no first-class department field (it lives under `groups`);
    // kept nullable for later backfill from `raw`.
    department: text("department"),
    // Keka enum: 0 = Working, 1 = Relieved.
    employmentStatus: integer("employment_status"),
    employmentStatusLabel: text("employment_status_label"),
    joiningDate: timestamp("joining_date", { withTimezone: true }),
    exitDate: timestamp("exit_date", { withTimezone: true }),
    // Reporting manager — Keka's `reportsTo`. Captured by id + email so the
    // hierarchy resolves regardless of sync order.
    managerKekaId: text("manager_keka_id"),
    managerEmail: text("manager_email"),
    managerName: text("manager_name"),
    // Identity bridge to an app user. null = unresolved.
    userId: text("user_id").references(() => users.id, { onDelete: "set null" }),
    // How userId was set: 'email_auto' | 'manual'. null while unresolved.
    resolvedVia: text("resolved_via"),
    // Full Keka EmployeeProfile payload — safety net for backfills.
    raw: jsonb("raw"),
    syncedAt: timestamp("synced_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("keka_employees_keka_id_idx").on(t.kekaEmployeeId),
    index("keka_employees_email_idx").on(t.email),
    index("keka_employees_user_idx").on(t.userId),
    index("keka_employees_manager_idx").on(t.managerKekaId),
  ]
);

// ---------------------------------------------------------------------------
// Keka Attendance — synced daily attendance from Keka's /time/attendance API.
// One row per (employee, date). The attendance API keys on `employeeNumber`
// (NOT the GUID the directory uses), so the number is the natural key and the
// GUID is best-effort resolved at sync time. Deliberately NO foreign key to
// keka_employees: the directory sync hard-prunes relieved staff, and historical
// attendance must survive that. `isAbsent` is a derived convenience flag (no
// clock-in and ~zero effective hours) for fast "who's out" queries; `dayType`
// (Keka's undocumented enum) + `raw` are retained so the heuristic can be
// refined without re-fetching.
// ---------------------------------------------------------------------------

export const kekaAttendance = pgTable(
  "keka_attendance",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    // Keka attendance natural key — the employee number from the API.
    employeeNumber: text("employee_number").notNull(),
    // Best-effort link to the directory GUID (resolved at sync time; null if the
    // employee isn't in the current active directory).
    kekaEmployeeId: text("keka_employee_id"),
    attendanceDate: date("attendance_date").notNull(),
    // Keka's day-type enum, stored raw (undocumented codes) for later decoding.
    dayType: text("day_type"),
    totalGrossHours: doublePrecision("total_gross_hours"),
    totalEffectiveHours: doublePrecision("total_effective_hours"),
    firstIn: timestamp("first_in", { withTimezone: true }),
    lastOut: timestamp("last_out", { withTimezone: true }),
    // Derived: no clock-in and no effective hours → treated as absent / on leave.
    // Heuristic until dayType is decoded; refine here, not at every read site.
    isAbsent: boolean("is_absent").notNull().default(false),
    raw: jsonb("raw"),
    syncedAt: timestamp("synced_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("keka_attendance_emp_date_idx").on(t.employeeNumber, t.attendanceDate),
    index("keka_attendance_date_idx").on(t.attendanceDate),
    index("keka_attendance_keka_id_idx").on(t.kekaEmployeeId),
  ]
);

// ---------------------------------------------------------------------------
// Keka Leave — synced leave requests from Keka's /time/leaverequests API. One
// row per request (which may span multiple dates). This is the AUTHORITATIVE
// "who's on leave" source (approved leave, with type incl. Comp Offs, filed
// ahead of time) — far better than the attendance-gap heuristic. Keyed on the
// request GUID; joins to people on employee_number like attendance. No FK to
// keka_employees (relieved staff are pruned; leave history must survive).
//   status: 0 = pending, 1 = approved, 3 = cancelled/rejected (decoded live).
//   fromSession/toSession: 0 = first half (AM), 1 = second half (PM) — half-days.
//   leaveTypeName/leaveTypeId: the first selection entry, denormalised for
//   querying; `raw` keeps the full selection[] for multi-type requests.
// ---------------------------------------------------------------------------

export const kekaLeave = pgTable(
  "keka_leave",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    // Keka leave-request GUID — the natural upsert key.
    kekaLeaveId: text("keka_leave_id").notNull(),
    employeeNumber: text("employee_number").notNull(),
    employeeIdentifier: text("employee_identifier"),
    fromDate: date("from_date").notNull(),
    toDate: date("to_date").notNull(),
    fromSession: integer("from_session"),
    toSession: integer("to_session"),
    status: integer("status"),
    statusLabel: text("status_label"),
    leaveTypeName: text("leave_type_name"),
    leaveTypeId: text("leave_type_id"),
    note: text("note"),
    requestedOn: timestamp("requested_on", { withTimezone: true }),
    raw: jsonb("raw"),
    syncedAt: timestamp("synced_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("keka_leave_id_idx").on(t.kekaLeaveId),
    index("keka_leave_emp_idx").on(t.employeeNumber),
    index("keka_leave_range_idx").on(t.fromDate, t.toDate),
    index("keka_leave_status_idx").on(t.status),
  ]
);

// ---------------------------------------------------------------------------
// Type exports
// ---------------------------------------------------------------------------

export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;
export type JiraProject = typeof jiraProjects.$inferSelect;
export type NewJiraProject = typeof jiraProjects.$inferInsert;
export type JiraIssue = typeof jiraIssues.$inferSelect;
export type NewJiraIssue = typeof jiraIssues.$inferInsert;
export type SlaRule = typeof slaRules.$inferSelect;
export type SlaViolation = typeof slaViolations.$inferSelect;
export type ProjectStatusMapping = typeof projectStatusMappings.$inferSelect;
export type NewProjectStatusMapping =
  typeof projectStatusMappings.$inferInsert;
export type CanonicalStatus = (typeof canonicalStatusEnum.enumValues)[number];
export type JiraSyncJob = typeof jiraSyncJobs.$inferSelect;
export type ProjectStakeholder = typeof projectStakeholders.$inferSelect;
export type UserIntegration = typeof userIntegrations.$inferSelect;
export type NewUserIntegration = typeof userIntegrations.$inferInsert;
export type Requirement = typeof requirements.$inferSelect;
export type NewRequirement = typeof requirements.$inferInsert;
export type ObserverBoard = typeof observerBoards.$inferSelect;
export type NewObserverBoard = typeof observerBoards.$inferInsert;
export type ObserverBoardMember = typeof observerBoardMembers.$inferSelect;
export type NewObserverBoardMember = typeof observerBoardMembers.$inferInsert;
export type FeatureRequest = typeof featureRequests.$inferSelect;
export type NewFeatureRequest = typeof featureRequests.$inferInsert;
export type FreshdeskTicket = typeof freshdeskTickets.$inferSelect;
export type NewFreshdeskTicket = typeof freshdeskTickets.$inferInsert;
export type FeatureFlag = typeof featureFlags.$inferSelect;
export type CalendarEvent = typeof calendarEvents.$inferSelect;
export type NewCalendarEvent = typeof calendarEvents.$inferInsert;
export type GithubOrg = typeof githubOrgs.$inferSelect;
export type NewGithubOrg = typeof githubOrgs.$inferInsert;
export type GithubRepo = typeof githubRepos.$inferSelect;
export type NewGithubRepo = typeof githubRepos.$inferInsert;
export type GithubAccount = typeof githubAccounts.$inferSelect;
export type NewGithubAccount = typeof githubAccounts.$inferInsert;
export type GithubContributorStat = typeof githubContributorStats.$inferSelect;
export type NewGithubContributorStat = typeof githubContributorStats.$inferInsert;
export type GithubSyncJob = typeof githubSyncJobs.$inferSelect;
export type KekaEmployee = typeof kekaEmployees.$inferSelect;
export type NewKekaEmployee = typeof kekaEmployees.$inferInsert;
export type KekaAttendance = typeof kekaAttendance.$inferSelect;
export type NewKekaAttendance = typeof kekaAttendance.$inferInsert;
export type KekaLeave = typeof kekaLeave.$inferSelect;
export type NewKekaLeave = typeof kekaLeave.$inferInsert;

// ---------------------------------------------------------------------------
// Release Notes — admin-authored "What's New" entries surfaced via the bell
// ---------------------------------------------------------------------------

export const releaseNotes = pgTable(
  "release_notes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    title: text("title").notNull(),
    body: text("body").notNull(), // markdown
    type: releaseNoteTypeEnum("type").notNull().default("INFO"),
    // Optional call-to-action link (e.g. to the page the note is about).
    linkLabel: text("link_label"),
    linkHref: text("link_href"),
    isPublished: boolean("is_published").notNull().default(false),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    // Null for system-seeded notes.
    createdBy: text("created_by").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("release_notes_published_idx").on(t.isPublished, t.publishedAt)]
);

export type ReleaseNote = typeof releaseNotes.$inferSelect;
export type NewReleaseNote = typeof releaseNotes.$inferInsert;

// Per-user record of which release notes a user has seen. One row = the user
// has acknowledged that note (read it in the bell or dismissed its alert
// modal). Drives the unread badge and stops alerts re-popping across devices.
export const releaseNoteReads = pgTable(
  "release_note_reads",
  {
    noteId: uuid("note_id")
      .notNull()
      .references(() => releaseNotes.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    seenAt: timestamp("seen_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.noteId, t.userId] }),
    index("release_note_reads_user_idx").on(t.userId),
  ]
);

export type ReleaseNoteRead = typeof releaseNoteReads.$inferSelect;
export type NewReleaseNoteRead = typeof releaseNoteReads.$inferInsert;

// ---------------------------------------------------------------------------
// Performance Scorecards — per-developer, per-quarter performance-review
// ratings. One row per (user_email, quarter_key), overwritten on each compute
// run. Sub-scores and their raw inputs are stored alongside a full breakdown
// blob so the drill-down renders without recomputation. Superuser-only.
// ---------------------------------------------------------------------------

export const performanceScorecards = pgTable(
  "performance_scorecards",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    // Normalized (lower-cased) developer email.
    userEmail: text("user_email").notNull(),
    // Fiscal quarter key, e.g. "2026-Q2".
    quarterKey: text("quarter_key").notNull(),
    // Timestamp of the compute run that produced this row.
    computedAt: timestamp("computed_at", { withTimezone: true })
      .notNull()
      .defaultNow(),

    // Bug Quality (§4.1)
    weightedBugs: doublePrecision("weighted_bugs").notNull().default(0),
    featureCount: integer("feature_count").notNull().default(0),
    // Priority-weighted credit for bugs this developer RESOLVED (Dev Owner →
    // Assignee). Added to the Bug Quality numerator so fixing bugs lifts the
    // score; the weighted-bug penalty above stays with the Issue Owner.
    bugsResolvedWeighted: doublePrecision("bugs_resolved_weighted")
      .notNull()
      .default(0),
    bugQualityPoints: doublePrecision("bug_quality_points"),

    // MTTR (§4.3) — minutes null when no qualifying samples.
    mttrMinutes: doublePrecision("mttr_minutes"),
    mttrPoints: doublePrecision("mttr_points"),

    // Sprint Commitment (§4.5) — points null when no due-dated tasks.
    sprintCommitmentNotDelayed: integer("sprint_commitment_not_delayed")
      .notNull()
      .default(0),
    sprintCommitmentTotal: integer("sprint_commitment_total").notNull().default(0),
    sprintCommitmentPoints: doublePrecision("sprint_commitment_points"),

    // Complex Tasks (§4.4)
    complexTasksCount: integer("complex_tasks_count").notNull().default(0),
    complexTasksPoints: doublePrecision("complex_tasks_points"),

    // AI / Underestimated Tasks (§4.6)
    underestimatedTasksCount: integer("underestimated_tasks_count")
      .notNull()
      .default(0),
    underestimatedTasksPoints: doublePrecision("underestimated_tasks_points"),

    // Weighted sum of sub-scores (§6.2), the original Performance Review
    // Score. Every completed Jira counts, including self-created-and-assigned
    // ones; this is deliberately the unfiltered rating and must stay that way
    // (see build.ts file header). 0-100.
    finalScore: doublePrecision("final_score").notNull().default(0),

    // The 2x2 Jira Complexity Rating grid — {all-Jiras, self-assigned-
    // excluded (NSA)} x {marked complexity, LOC-predicted ("expected")
    // complexity}. Unlike finalScore above, each of these four is ONLY the
    // Complex Tasks metric's own contribution (0-30), not the full four-metric
    // composite — see build.ts file header for why.

    // COMPLEX. (M) — all-Jiras, marked complexity.
    markedComplexityScoreAll: doublePrecision("marked_complexity_score_all")
      .notNull()
      .default(0),

    // COMPLEX. (E) — all-Jiras, LOC-predicted complexity.
    expectedComplexityScoreAll: doublePrecision("expected_complexity_score_all")
      .notNull()
      .default(0),

    // COMPLEX NSA. (M) — self-assigned Jiras (reporter === credited person)
    // excluded entirely at attribution time (build.ts), marked complexity.
    markedComplexityScore: doublePrecision("marked_complexity_score")
      .notNull()
      .default(0),

    // COMPLEX NSA. (E) — same self-assigned exclusion as NSA (M), LOC-
    // predicted complexity instead of marked.
    expectedComplexityScore: doublePrecision("expected_complexity_score")
      .notNull()
      .default(0),

    // SCORE NSA. (E) — unlike the four COMPLEX columns above (Complex Tasks
    // contribution alone, 0-30), this is the full four-metric composite
    // (0-100), same formula as finalScore, but computed over the
    // self-assigned-excluded population with Complex Tasks weighted by
    // LOC-predicted complexity instead of marked. Directly comparable to
    // finalScore, not to the COMPLEX columns.
    scoreNsaExpected: doublePrecision("score_nsa_expected").notNull().default(0),

    // Complexity Accuracy, all-Jiras: of every task (checked), how many had
    // marked complexity equal to what the LOC predicts (correct) — e.g.
    // correct=9, checked=30 renders as "9/30 (30%)". Shown in the Details
    // drill-down, not the leaderboard. Re-derived fresh on every recompute.
    complexityAccuracyAllCorrect: integer("complexity_accuracy_all_correct")
      .notNull()
      .default(0),
    complexityAccuracyAllChecked: integer("complexity_accuracy_all_checked")
      .notNull()
      .default(0),

    // Complexity Accuracy, NSA — the same tally restricted to the
    // non-self-assigned population (the two COMPLEX NSA. columns above).
    complexityAccuracyCorrect: integer("complexity_accuracy_correct")
      .notNull()
      .default(0),
    complexityAccuracyChecked: integer("complexity_accuracy_checked")
      .notNull()
      .default(0),

    // Full §6.4-style contribution breakdown (per-metric raw → points → weight
    // → contribution) plus display metadata, for the drill-down view.
    breakdown: jsonb("breakdown").$type<Record<string, unknown>>().default({}),
  },
  (t) => [
    uniqueIndex("performance_scorecards_user_quarter_idx").on(
      t.userEmail,
      t.quarterKey
    ),
    index("performance_scorecards_quarter_idx").on(t.quarterKey),
    index("performance_scorecards_quarter_score_idx").on(
      t.quarterKey,
      t.finalScore
    ),
  ]
);

export type PerformanceScorecard = typeof performanceScorecards.$inferSelect;
export type NewPerformanceScorecard = typeof performanceScorecards.$inferInsert;

// ---------------------------------------------------------------------------
// Jira Self-Assigned Overrides — a superuser's manual correction of whether a
// specific Jira counts as self-assigned (reporter === credited person) for
// scoring purposes. Keyed by jiraKey alone (not per-quarter): a Jira is the
// same issue regardless of which quarter it's scored in, so one override
// applies everywhere that key is ever encountered. Persists across
// Recompute — build.ts checks this table before falling back to the computed
// reporter === credited-person comparison (isSelfAssigned).
// ---------------------------------------------------------------------------

export const jiraSelfAssignedOverrides = pgTable("jira_self_assigned_overrides", {
  jiraKey: text("jira_key").primaryKey(), // upper-cased, e.g. "CAV-2245"
  // true = force this Jira to count as self-assigned regardless of what
  // reporter/credited-person actually says; false = force it to NOT count as
  // self-assigned.
  selfAssigned: boolean("self_assigned").notNull(),
  note: text("note"),
  setBy: text("set_by")
    .notNull()
    .references(() => users.id),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export type JiraSelfAssignedOverride = typeof jiraSelfAssignedOverrides.$inferSelect;
export type NewJiraSelfAssignedOverride = typeof jiraSelfAssignedOverrides.$inferInsert;

// ---------------------------------------------------------------------------
// Delay Logs — recorded reasons for why a task/bug is delayed. An issue can
// accrue many editable entries over its lifetime, one per delay event, rather
// than a single open/resolve flag. `linkedProjectId`/
// `linkedIssueId` are set only for the two "other project" categories, where
// the delay is attributed to a task/bug in a different project.
// ---------------------------------------------------------------------------

export const delayReasonCategoryEnum = pgEnum("delay_reason_category", DELAY_CATEGORY_VALUES);
// Which UI surface a delay was originally logged from. Nullable — only
// Sprint Tracking's and Delivery Tracking's <DelayLogButton> usages pass
// this; every other surface (My Tasks, Project Tracking, dashboards, etc.)
// leaves it unset, and every entry logged before this column existed is
// null too. Purely informational: a delay is already visible from every
// surface regardless of this value, since delay_logs is keyed by issue_id,
// not by where it was recorded — this just labels which one it was.
export const delayRecordedInEnum = pgEnum("delay_recorded_in", ["sprint", "delivery"]);

export const delayLogs = pgTable(
  "delay_logs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    issueId: uuid("issue_id")
      .notNull()
      .references(() => jiraIssues.id, { onDelete: "cascade" }),
    // Denormalized for fast project-wise analytics without joining through the issue.
    projectId: uuid("project_id")
      .notNull()
      .references(() => jiraProjects.id, { onDelete: "cascade" }),
    category: delayReasonCategoryEnum("category").notNull(),
    recordedIn: delayRecordedInEnum("recorded_in"),
    delayDate: date("delay_date").notNull(),
    // Person responsible for this specific delay — defaults to the issue's
    // resolved owner in the UI, but editable per entry, so it's captured here
    // (not just derived from the issue) to preserve history if ownership changes.
    responsibleEmail: text("responsible_email"),
    responsibleName: text("responsible_name"),
    note: text("note"),
    // Set only when category is 'other_project_task' / 'other_project_bug'.
    linkedProjectId: uuid("linked_project_id").references(() => jiraProjects.id, {
      onDelete: "set null",
    }),
    linkedIssueId: uuid("linked_issue_id").references(() => jiraIssues.id, {
      onDelete: "set null",
    }),
    loggedBy: text("logged_by")
      .notNull()
      .references(() => users.id),
    loggedByName: text("logged_by_name"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    // Soft-delete: NULL = active. Deleting an entry never destroys the row
    // (and with it logged_by/logged_by_name) — it just deactivates it and
    // records who did that and when.
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    deletedBy: text("deleted_by").references(() => users.id),
    deletedByName: text("deleted_by_name"),
  },
  (t) => [
    index("delay_logs_issue_idx").on(t.issueId),
    index("delay_logs_project_idx").on(t.projectId),
    index("delay_logs_responsible_idx").on(t.responsibleEmail),
    index("delay_logs_category_idx").on(t.category),
    index("delay_logs_active_idx").on(t.deletedAt),
  ]
);

export type DelayLog = typeof delayLogs.$inferSelect;
export type NewDelayLog = typeof delayLogs.$inferInsert;
export type DelayReasonCategory = (typeof delayReasonCategoryEnum.enumValues)[number];
export type DelayRecordedIn = (typeof delayRecordedInEnum.enumValues)[number];

// ---------------------------------------------------------------------------
// Deliveries — a named batch of Jira tasks/bugs committed to ship by one
// target date. The same issue can belong to several deliveries at once (no
// uniqueness on issueId alone, only on (deliveryId, issueId)) — when that
// happens, every surface that shows the issue resolves to whichever
// delivery is nearest (soonest upcoming, else most recently overdue).
// ---------------------------------------------------------------------------

export const deliveryStatusEnum = pgEnum("delivery_status", DELIVERY_STATUS_VALUES);

export const deliveries = pgTable(
  "deliveries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => jiraProjects.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    deliveryDate: date("delivery_date").notNull(),
    // How many days before deliveryDate the reminder banner starts showing
    // to responsible people / item assignees.
    notifyDaysBefore: integer("notify_days_before").notNull().default(5),
    // Parallel arrays (same idiom as jiraIssues.additionalAssigneeEmails) —
    // `users` has no display-name column, and the banner/UI need a name to
    // show without an extra join per delivery.
    responsibleEmails: text("responsible_emails")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    responsibleNames: text("responsible_names")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    createdBy: text("created_by")
      .notNull()
      .references(() => users.id),
    createdByName: text("created_by_name"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    // Soft-delete: NULL = active. Matches delayLogs' pattern — deletion never
    // destroys history a banner/analytics query might still reference.
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    deletedBy: text("deleted_by").references(() => users.id),
    deletedByName: text("deleted_by_name"),
    // Marked complete once every item in the delivery is "delivered" — the
    // server gate lives in the PATCH route, not here. Distinct from
    // deletedAt: a completed delivery is a success, not a removal, and stays
    // fully counted in history/exports; it just default-hides from the
    // active list (a "Show completed" toggle reveals it) the way a done
    // checklist collapses rather than disappears.
    completedAt: timestamp("completed_at", { withTimezone: true }),
    completedBy: text("completed_by").references(() => users.id),
    completedByName: text("completed_by_name"),
  },
  (t) => [
    index("deliveries_project_idx").on(t.projectId),
    index("deliveries_date_idx").on(t.deliveryDate),
    index("deliveries_active_idx").on(t.deletedAt),
    index("deliveries_completed_idx").on(t.completedAt),
    index("deliveries_responsible_emails_gin_idx").using("gin", t.responsibleEmails),
  ]
);

export const deliveryItems = pgTable(
  "delivery_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    deliveryId: uuid("delivery_id")
      .notNull()
      .references(() => deliveries.id, { onDelete: "cascade" }),
    issueId: uuid("issue_id")
      .notNull()
      .references(() => jiraIssues.id, { onDelete: "cascade" }),
    addedBy: text("added_by")
      .notNull()
      .references(() => users.id),
    addedByName: text("added_by_name"),
    addedAt: timestamp("added_at", { withTimezone: true }).notNull().defaultNow(),
    status: deliveryStatusEnum("status").notNull().default("pending"),
    statusComment: text("status_comment"),
    // Null until the first status change — "who marked this, and when."
    // Deliberately current-state only (no append-only history table), same
    // simplicity tradeoff as removal being a hard delete below.
    statusSetBy: text("status_set_by").references(() => users.id),
    statusSetByName: text("status_set_by_name"),
    statusSetAt: timestamp("status_set_at", { withTimezone: true }),
  },
  (t) => [
    // Only (deliveryId, issueId) is unique — an issue can be a member of
    // many different deliveries at once, just not the same one twice.
    uniqueIndex("delivery_items_delivery_issue_idx").on(t.deliveryId, t.issueId),
    index("delivery_items_delivery_idx").on(t.deliveryId),
    index("delivery_items_issue_idx").on(t.issueId),
    index("delivery_items_status_idx").on(t.status),
  ]
);

// ---------------------------------------------------------------------------
// Delivery Transfers — permanent record of every time an item was migrated
// from one delivery to another. Unlike delivery_items itself (deliberately
// current-state only, see its comment above), a transfer is an event, not
// ongoing state, so it's never edited or soft-deleted once written — the
// append-only audit trail delivery_items intentionally doesn't keep for its
// own status changes.
// ---------------------------------------------------------------------------

export const deliveryTransfers = pgTable(
  "delivery_transfers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    issueId: uuid("issue_id")
      .notNull()
      .references(() => jiraIssues.id, { onDelete: "cascade" }),
    // The delivery_items row this transfer created in the target delivery.
    // Set null (not cascade) on delete: if that row is later removed or
    // migrated again, the fact "X moved this from A to B on this date" is
    // still true and still worth showing.
    newItemId: uuid("new_item_id").references(() => deliveryItems.id, { onDelete: "set null" }),
    // Denormalized name+date on both sides (same idiom as responsibleNames/
    // completedByName above) — history stays readable even if a delivery is
    // later renamed. FK is set null, not cascade: a transfer record must
    // never be destroyed by anything happening to the delivery it references.
    fromDeliveryId: uuid("from_delivery_id").references(() => deliveries.id, { onDelete: "set null" }),
    fromDeliveryName: text("from_delivery_name").notNull(),
    fromDeliveryDate: date("from_delivery_date").notNull(),
    toDeliveryId: uuid("to_delivery_id").references(() => deliveries.id, { onDelete: "set null" }),
    toDeliveryName: text("to_delivery_name").notNull(),
    toDeliveryDate: date("to_delivery_date").notNull(),
    movedBy: text("moved_by")
      .notNull()
      .references(() => users.id),
    movedByName: text("moved_by_name"),
    movedAt: timestamp("moved_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("delivery_transfers_issue_idx").on(t.issueId),
    index("delivery_transfers_issue_moved_at_idx").on(t.issueId, t.movedAt),
  ]
);

// ---------------------------------------------------------------------------
// Delivery Status History — permanent record of every time an item's
// delivery outcome changed (pending → delivered, etc). Status itself mirrors
// to every delivery_items row sharing the issue (see the PATCH route), but
// this logs ONE event per change, against whichever delivery the edit was
// made through — same "event, not ongoing state" reasoning as
// delivery_transfers above.
// ---------------------------------------------------------------------------

export const deliveryStatusHistory = pgTable(
  "delivery_status_history",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    issueId: uuid("issue_id")
      .notNull()
      .references(() => jiraIssues.id, { onDelete: "cascade" }),
    // Denormalized name (same idiom as deliveryTransfers) so history stays
    // readable even if the delivery is later renamed or soft-deleted.
    deliveryId: uuid("delivery_id").references(() => deliveries.id, { onDelete: "set null" }),
    deliveryName: text("delivery_name").notNull(),
    // Null on the very first status ever recorded for this issue.
    fromStatus: deliveryStatusEnum("from_status"),
    toStatus: deliveryStatusEnum("to_status").notNull(),
    statusComment: text("status_comment"),
    changedBy: text("changed_by")
      .notNull()
      .references(() => users.id),
    changedByName: text("changed_by_name"),
    changedAt: timestamp("changed_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("delivery_status_history_issue_idx").on(t.issueId),
    index("delivery_status_history_issue_changed_at_idx").on(t.issueId, t.changedAt),
  ]
);

export type Delivery = typeof deliveries.$inferSelect;
export type NewDelivery = typeof deliveries.$inferInsert;
export type DeliveryItem = typeof deliveryItems.$inferSelect;
export type NewDeliveryItem = typeof deliveryItems.$inferInsert;
export type DeliveryStatus = (typeof deliveryStatusEnum.enumValues)[number];
export type DeliveryTransfer = typeof deliveryTransfers.$inferSelect;
export type NewDeliveryTransfer = typeof deliveryTransfers.$inferInsert;
export type DeliveryStatusHistoryRow = typeof deliveryStatusHistory.$inferSelect;
export type NewDeliveryStatusHistoryRow = typeof deliveryStatusHistory.$inferInsert;

// ---------------------------------------------------------------------------
// Delivery Movements — moving a delivery's Jiras to one environment (demo /
// uat / prod): which Jiras are included, whether each is ready (derived from
// the deployment-record comments on the Jira, never stored as bodies), the
// branches to release, and three sign-offs. Deliberately small: no Jira
// comment text lives here, only pointers, so the tables stay cheap and the
// large jira_issues / github_pull_requests tables are untouched. Enums (not
// text + check) for the closed sets, same as delivery_status above. Every
// jsonb column has a documented size cap, enforced by a CHECK here and by the
// same constant (src/lib/movement/values.ts) in code.
// Heads-up: a movement outlives its delivery's soft-delete / completion, so
// cron and list queries must join deliveries and skip deleted_at / completed_at.
// ---------------------------------------------------------------------------

export const movementEnvironmentEnum = pgEnum("movement_environment", MOVEMENT_ENVIRONMENT_VALUES);
export const movementStatusEnum = pgEnum("movement_status", MOVEMENT_STATUS_VALUES);
export const movementSlotEnum = pgEnum("movement_slot", MOVEMENT_SLOT_VALUES);
export const movementReadinessEnum = pgEnum("movement_readiness", MOVEMENT_READINESS_VALUES);
export const movementResultEnum = pgEnum("movement_result", MOVEMENT_RESULT_VALUES);
export const movementSnapshotReasonEnum = pgEnum(
  "movement_snapshot_reason",
  MOVEMENT_SNAPSHOT_REASON_VALUES
);

// Postgres bytea <-> Buffer; drizzle has no built-in column for it.
const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType() {
    return "bytea";
  },
});

export const deliveryMovements = pgTable(
  "delivery_movements",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    deliveryId: uuid("delivery_id")
      .notNull()
      .references(() => deliveries.id, { onDelete: "cascade" }),
    environment: movementEnvironmentEnum("environment").notNull(),
    status: movementStatusEnum("status").notNull().default("draft"),
    // [{repo, branch}] chosen for release: at most MAX_BRANCH_REPOS (30) entries, a few hundred bytes each.
    branches: jsonb("branches").notNull().default(sql`'[]'::jsonb`),
    // Hash of the merged checklist; a sign-off is valid only for the hash it signed.
    checklistHash: text("checklist_hash"),
    createdBy: text("created_by")
      .notNull()
      .references(() => users.id),
    createdByName: text("created_by_name"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    startedAt: timestamp("started_at", { withTimezone: true }),
    doneAt: timestamp("done_at", { withTimezone: true }),
    doneBy: text("done_by").references(() => users.id),
    doneByName: text("done_by_name"),
    // Real changes only (status, branches, sign-offs, hash); written by the service.
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    // Last time the Jira records were re-checked, written by the refresh/cron
    // routine even when nothing changed (so the UI can say "checked 2 min ago"
    // without touching updated_at).
    refreshedAt: timestamp("refreshed_at", { withTimezone: true }),
    // Checklist hash for which the reset+notify mail was last sent; written by
    // the refresh/cron routine so the same change never mails twice.
    lastNotifiedHash: text("last_notified_hash"),
    // gzip'd JSON {version, items:[{issue, key, records:[ParsedRecord], readiness, warnings}]}: the
    // parsed records of ALL items, so ticking Jiras, picking branches, overrides and sign-off rebuild
    // the checklist with no Jira call. Written only when the set of (commentId, updated) pointers
    // changed. NEVER select it in list queries (name the columns); capped at MAX_INPUTS_BYTES (4 MiB).
    inputs: bytea("inputs"),
    inputsHash: text("inputs_hash"),
    // Set (generic text, never internals) when a refresh could not persist its result (e.g. the parsed
    // records exceed the inputs cap): approvals (sign / start) are refused while it is set; a later
    // successful refresh clears it.
    refreshError: text("refresh_error"),
    // Hash of the Flux-side comment edits (delivery_movement_comment_edits); null = none. Lets a read know the edits
    // part of the checklist cache key without a query, and is set by the service whenever an edit is saved or reset.
    commentEditsHash: text("comment_edits_hash"),
  },
  (t) => [
    // One live movement per delivery+environment; a cancelled one can be redone.
    // It also serves lookups of LIVE movements by delivery_id (leading column);
    // lookups that include cancelled ones are rare history reads and scan the
    // few rows of one delivery. Do not add a delivery_id index.
    uniqueIndex("delivery_movements_delivery_env_live_idx")
      .on(t.deliveryId, t.environment)
      .where(sql`${t.status} <> 'cancelled'`),
    check(
      "delivery_movements_branches_cap",
      sql`jsonb_array_length(${t.branches}) <= ${sql.raw(String(MAX_BRANCH_REPOS))}`
    ),
    check(
      "delivery_movements_refresh_error_cap",
      sql`char_length(${t.refreshError}) <= ${sql.raw(String(MAX_REFRESH_ERROR_CHARS))}`
    ),
    check(
      "delivery_movements_inputs_cap",
      sql`octet_length(${t.inputs}) <= ${sql.raw(String(MAX_INPUTS_BYTES))}`
    ),
  ]
);

export const deliveryMovementItems = pgTable(
  "delivery_movement_items",
  {
    movementId: uuid("movement_id")
      .notNull()
      .references(() => deliveryMovements.id, { onDelete: "cascade" }),
    issueId: uuid("issue_id")
      .notNull()
      .references(() => jiraIssues.id, { onDelete: "cascade" }),
    included: boolean("included").notNull().default(true),
    // True once a person ticked or unticked this Jira: a refresh then never changes `included`.
    // While false, a Jira that was blocked and becomes ready is ticked automatically.
    tickSet: boolean("tick_set").notNull().default(false),
    // Owned by the refresh routine, which recomputes ready/blocked from the
    // records. An 'override' survives a refresh until the record becomes valid
    // (then it becomes 'ready') or an admin revokes it; revoke clears every
    // override_* column and recomputes.
    readiness: movementReadinessEnum("readiness").notNull().default("blocked"),
    overrideReason: text("override_reason"),
    overrideBy: text("override_by").references(() => users.id),
    overrideByName: text("override_by_name"),
    overrideAt: timestamp("override_at", { withTimezone: true }),
    result: movementResultEnum("result").notNull().default("pending"),
    resultComment: text("result_comment"),
    // POINTERS only: [{repo, pr, commentId, version, updated, status}], at most
    // MAX_RECORD_REFS_PER_ITEM (50) per Jira, about 150 bytes each. Never comment bodies.
    recordRefs: jsonb("record_refs").notNull().default(sql`'[]'::jsonb`),
    // [{code, message}], at most MAX_WARNINGS_PER_ITEM (20), message under 200 chars.
    warnings: jsonb("warnings").notNull().default(sql`'[]'::jsonb`),
  },
  (t) => [
    primaryKey({ columns: [t.movementId, t.issueId] }),
    check(
      "delivery_movement_items_override_complete",
      sql`${t.readiness} <> 'override' OR (${t.overrideReason} IS NOT NULL AND ${t.overrideBy} IS NOT NULL AND ${t.overrideAt} IS NOT NULL)`
    ),
    check(
      "delivery_movement_items_warnings_cap",
      sql`jsonb_array_length(${t.warnings}) <= ${sql.raw(String(MAX_WARNINGS_PER_ITEM))}`
    ),
    check(
      "delivery_movement_items_record_refs_cap",
      sql`jsonb_array_length(${t.recordRefs}) <= ${sql.raw(String(MAX_RECORD_REFS_PER_ITEM))}`
    ),
    // "Which movements include this Jira" (the PK already serves movement_id lookups).
    index("delivery_movement_items_issue_idx").on(t.issueId),
  ]
);

export const deliveryMovementSignoffs = pgTable(
  "delivery_movement_signoffs",
  {
    movementId: uuid("movement_id")
      .notNull()
      .references(() => deliveryMovements.id, { onDelete: "cascade" }),
    slot: movementSlotEnum("slot").notNull(),
    userEmail: text("user_email").notNull(),
    userName: text("user_name"),
    // Null until the person signs; signedHash is the checklist hash they signed.
    signedAt: timestamp("signed_at", { withTimezone: true }),
    signedHash: text("signed_hash"),
  },
  (t) => [primaryKey({ columns: [t.movementId, t.slot] })]
);

// gzip'd JSON of the checklist at sign-off / start / done so "what changed
// since you signed" survives a later edit of a Jira comment. Deduped by hash.
// Rules for readers/writers: never select `body` in list queries (select
// explicit columns); insert with onConflictDoNothing on (movement_id, hash);
// dedupe keeps only the FIRST reason/taken_by for a hash, so look snapshots up
// by hash, never by reason. Body is capped at MAX_SNAPSHOT_BYTES (1 MiB).
export const deliveryMovementSnapshots = pgTable(
  "delivery_movement_snapshots",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    movementId: uuid("movement_id")
      .notNull()
      .references(() => deliveryMovements.id, { onDelete: "cascade" }),
    hash: text("hash").notNull(),
    reason: movementSnapshotReasonEnum("reason").notNull(),
    takenAt: timestamp("taken_at", { withTimezone: true }).notNull().defaultNow(),
    takenBy: text("taken_by").references(() => users.id),
    body: bytea("body").notNull(),
  },
  (t) => [
    uniqueIndex("delivery_movement_snapshots_movement_hash_idx").on(t.movementId, t.hash),
    check(
      "delivery_movement_snapshots_body_cap",
      sql`octet_length(${t.body}) <= ${sql.raw(String(MAX_SNAPSHOT_BYTES))}`
    ),
  ]
);

// Append-only; written only on a real change (never on a refresh that found nothing).
export const deliveryMovementEvents = pgTable(
  "delivery_movement_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    movementId: uuid("movement_id")
      .notNull()
      .references(() => deliveryMovements.id, { onDelete: "cascade" }),
    // Open set (created, signed, reset, override, ...): text so a new event type needs no migration.
    type: text("type").notNull(),
    actor: text("actor").references(() => users.id),
    actorName: text("actor_name"),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
    // Small diff, truncated in code to MAX_EVENT_DETAIL_BYTES (4 KB); the DB
    // check is a looser 16 KB backstop.
    detail: jsonb("detail"),
  },
  (t) => [
    index("delivery_movement_events_movement_at_idx").on(t.movementId, t.at),
    check(
      "delivery_movement_events_detail_cap",
      sql`pg_column_size(${t.detail}) < ${sql.raw(String(MAX_EVENT_DETAIL_DB_BYTES))}`
    ),
  ]
);

// A person's correction of one AI-written review comment, kept in Flux only (Jira stays read-only). It REPLACES the
// parsed record of that comment when the checklist is built; the stored inputs keep the Jira-parsed records. The
// primary key serves every lookup (by movement); no other index.
export const deliveryMovementCommentEdits = pgTable(
  "delivery_movement_comment_edits",
  {
    movementId: uuid("movement_id")
      .notNull()
      .references(() => deliveryMovements.id, { onDelete: "cascade" }),
    issueId: uuid("issue_id")
      .notNull()
      .references(() => jiraIssues.id, { onDelete: "cascade" }),
    commentId: text("comment_id").notNull(),
    editedText: text("edited_text").notNull(),
    editedBy: text("edited_by")
      .notNull()
      .references(() => users.id),
    editedByName: text("edited_by_name"),
    editedAt: timestamp("edited_at", { withTimezone: true }).notNull().defaultNow(),
    // The Jira comment's `updated` when it was edited: a later change on Jira marks the edit stale (it is kept).
    baseUpdated: text("base_updated"),
  },
  (t) => [
    primaryKey({ columns: [t.movementId, t.commentId] }),
    check("delivery_movement_comment_edits_text_cap", sql`char_length(${t.editedText}) <= ${sql.raw(String(MAX_COMMENT_EDIT_CHARS))}`),
  ]
);

// ONE summary per movement (overwritten): the AI-merged one, or the deterministic roll-up when the AI is off / on
// hold / failed. `hash` is the hash of the checklist input it describes (a different current hash = stale). The
// attempt columns are the rate limit (1 AI call per 20 s, 30 per day). Prompts and raw model output are never stored.
export const deliveryMovementSummaries = pgTable(
  "delivery_movement_summaries",
  {
    movementId: uuid("movement_id")
      .primaryKey()
      .references(() => deliveryMovements.id, { onDelete: "cascade" }),
    hash: text("hash").notNull(),
    source: text("source").notNull(),
    model: text("model"),
    body: jsonb("body").notNull(),
    // A plain reason when `source` is 'rules' although an AI summary was wanted (no key, on hold, failed).
    note: text("note"),
    generatedBy: text("generated_by").references(() => users.id),
    generatedAt: timestamp("generated_at", { withTimezone: true }).notNull().defaultNow(),
    inputHash: text("input_hash"),
    lastAttemptAt: timestamp("last_attempt_at", { withTimezone: true }),
    attemptsDay: text("attempts_day"),
    attemptsToday: integer("attempts_today").notNull().default(0),
  },
  (t) => [
    check("delivery_movement_summaries_source_check", sql`${t.source} in ('ai', 'rules')`),
    check("delivery_movement_summaries_body_cap", sql`pg_column_size(${t.body}) < ${sql.raw(String(MAX_SUMMARY_BYTES))}`),
  ]
);

export type DeliveryMovementCommentEdit = typeof deliveryMovementCommentEdits.$inferSelect;
export type DeliveryMovementSummary = typeof deliveryMovementSummaries.$inferSelect;

export type DeliveryMovement = typeof deliveryMovements.$inferSelect;
export type NewDeliveryMovement = typeof deliveryMovements.$inferInsert;
export type DeliveryMovementItem = typeof deliveryMovementItems.$inferSelect;
export type NewDeliveryMovementItem = typeof deliveryMovementItems.$inferInsert;
export type DeliveryMovementSignoff = typeof deliveryMovementSignoffs.$inferSelect;
export type NewDeliveryMovementSignoff = typeof deliveryMovementSignoffs.$inferInsert;
export type DeliveryMovementSnapshot = typeof deliveryMovementSnapshots.$inferSelect;
export type NewDeliveryMovementSnapshot = typeof deliveryMovementSnapshots.$inferInsert;
export type DeliveryMovementEvent = typeof deliveryMovementEvents.$inferSelect;
export type NewDeliveryMovementEvent = typeof deliveryMovementEvents.$inferInsert;

// ---------------------------------------------------------------------------
// Sprints — an internal, time-boxed iteration (start → end date) holding Jira
// issues, tracked natively here because the team's Jira projects are
// business-type and have no real Jira sprints. Deliberately a separate table
// from deliveries (not a `kind` flag on it): deliveries are client-facing
// with their own manual outcome statuses, reminder banners, and cross-surface
// badges — sprints are internal, and their per-item progress is derived from
// the issue's synced Jira status, never set by hand. Keeping them apart means
// no deliveries query can ever accidentally leak a sprint into a client view.
// ---------------------------------------------------------------------------

// A workstream clubs related sprints inside one project — "a project inside a
// project" (e.g. the "Wholesaler App" initiative holding its Demo 1/2/3
// sprints). Sprints reference it optionally; deleting a workstream releases
// its sprints (SET NULL) rather than deleting them.
export const sprintWorkstreams = pgTable(
  "sprint_workstreams",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => jiraProjects.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    description: text("description"),
    createdBy: text("created_by")
      .notNull()
      .references(() => users.id),
    createdByName: text("created_by_name"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("sprint_workstreams_project_idx").on(t.projectId)]
);

export const sprints = pgTable(
  "sprints",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    // A sprint is owned by EITHER a Jira project OR a Team Pulse board
    // (exactly one — the API enforces it; the schema can't). Board sprints
    // may pull issues from ANY project, so their items carry per-issue
    // project context.
    projectId: uuid("project_id").references(() => jiraProjects.id, { onDelete: "cascade" }),
    boardId: uuid("board_id").references(() => observerBoards.id, { onDelete: "cascade" }),
    // Optional grouping into a workstream (project sprints only; must belong
    // to the same project — the API validates).
    workstreamId: uuid("workstream_id").references(() => sprintWorkstreams.id, {
      onDelete: "set null",
    }),
    name: text("name").notNull(),
    // Optional sprint goal — the one-line "why this iteration exists".
    goal: text("goal"),
    startDate: date("start_date").notNull(),
    endDate: date("end_date").notNull(),
    createdBy: text("created_by")
      .notNull()
      .references(() => users.id),
    createdByName: text("created_by_name"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    // Standard Scrum lifecycle: planned → active → closed. A sprint becomes
    // active by an explicit "start" action (NULL = still planned), not by its
    // start date arriving — starting is when the commitment snapshot is taken
    // (every item then in the sprint gets sprint_items.committed = true).
    // Only one sprint per project may be active at a time (Jira's default);
    // the PATCH route enforces it.
    startedAt: timestamp("started_at", { withTimezone: true }),
    startedBy: text("started_by").references(() => users.id),
    startedByName: text("started_by_name"),
    // Soft-delete, same reasoning as deliveries.
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    deletedBy: text("deleted_by").references(() => users.id),
    deletedByName: text("deleted_by_name"),
    // Closing a sprint is a calendar event, not a success gate — unlike a
    // delivery, a sprint completes on schedule with unfinished items still in
    // it (that's exactly the spillover the tracker exists to expose), so the
    // PATCH route has no "everything done first" check.
    completedAt: timestamp("completed_at", { withTimezone: true }),
    completedBy: text("completed_by").references(() => users.id),
    completedByName: text("completed_by_name"),
  },
  (t) => [
    index("sprints_project_idx").on(t.projectId),
    index("sprints_dates_idx").on(t.startDate, t.endDate),
    index("sprints_active_idx").on(t.deletedAt),
    index("sprints_completed_idx").on(t.completedAt),
    index("sprints_workstream_idx").on(t.workstreamId),
    index("sprints_board_idx").on(t.boardId),
  ]
);

export const sprintItems = pgTable(
  "sprint_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sprintId: uuid("sprint_id")
      .notNull()
      .references(() => sprints.id, { onDelete: "cascade" }),
    issueId: uuid("issue_id")
      .notNull()
      .references(() => jiraIssues.id, { onDelete: "cascade" }),
    addedBy: text("added_by")
      .notNull()
      .references(() => users.id),
    addedByName: text("added_by_name"),
    addedAt: timestamp("added_at", { withTimezone: true }).notNull().defaultNow(),
    // The commitment snapshot, Jira Sprint Report semantics: stamped true for
    // every item in the sprint at the moment it is STARTED. Items added while
    // the sprint is still planned wait for that stamp; items added after
    // start keep false — they're the "added after start" scope change the
    // report calls out (the asterisk convention).
    committed: boolean("committed").notNull().default(false),
    // Scope changes on an ACTIVE sprint must carry a reason (enforced by the
    // routes, shown on the card and in the report) — adding to a planned
    // sprint is just planning and carries none.
    addedComment: text("added_comment"),
    // Scope-change audit for the other direction: removing an item from an
    // ACTIVE (started) sprint is a soft removal so the sprint report can show
    // "removed from sprint" — Jira tracks these too. Removals from a sprint
    // still in planning are hard deletes: backlog grooming isn't scope change.
    removedAt: timestamp("removed_at", { withTimezone: true }),
    removedBy: text("removed_by").references(() => users.id),
    removedByName: text("removed_by_name"),
    removedComment: text("removed_comment"),
    // Carryover provenance: set when this item spilled over from an earlier
    // sprint. Denormalized name (deliveryTransfers idiom) so the origin stays
    // readable even if that sprint is later renamed or soft-deleted. Carryover
    // COPIES into the next sprint — the unfinished row stays in the closed
    // sprint as the spillover record.
    carriedFromSprintId: uuid("carried_from_sprint_id").references(() => sprints.id, {
      onDelete: "set null",
    }),
    carriedFromSprintName: text("carried_from_sprint_name"),
  },
  (t) => [
    // An issue can sit in many sprints over time (that's carryover), just not
    // the same sprint twice.
    uniqueIndex("sprint_items_sprint_issue_idx").on(t.sprintId, t.issueId),
    index("sprint_items_sprint_idx").on(t.sprintId),
    index("sprint_items_issue_idx").on(t.issueId),
  ]
);

export type Sprint = typeof sprints.$inferSelect;
export type NewSprint = typeof sprints.$inferInsert;
export type SprintItem = typeof sprintItems.$inferSelect;
export type NewSprintItem = typeof sprintItems.$inferInsert;

// ---------------------------------------------------------------------------
// Sprint Notes — the running log kept by whoever is driving the sprint:
// standup takeaways, blockers, decisions, "why we dropped X" — anything that
// belongs to the ITERATION rather than to one issue. Per-issue discussion
// stays in Jira (the item comment modal posts straight to the issue); this is
// deliberately Flux-local because these projects have no real Jira sprint to
// hang a comment on.
//
// A thread of dated entries rather than one editable blob: sprint notes are
// written a day at a time, and the sprint report is only useful if each entry
// keeps the date and author it was written with. An entry is editable by its
// author and soft-deleted (never destroyed) so the history stays intact.
// ---------------------------------------------------------------------------
export const sprintNotes = pgTable(
  "sprint_notes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sprintId: uuid("sprint_id")
      .notNull()
      .references(() => sprints.id, { onDelete: "cascade" }),
    body: text("body").notNull(),
    authorId: text("author_id")
      .notNull()
      .references(() => users.id),
    // Denormalized author name (the created_by_name idiom used across sprints
    // and deliveries) so a note stays attributable in the Excel report and in
    // emails without joining users.
    authorName: text("author_name"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    // Stamped the first time the body changes — the note then renders as
    // "edited", so a rewritten note is never mistaken for what was said live.
    editedAt: timestamp("edited_at", { withTimezone: true }),
    // Soft-delete, same reasoning as delay_logs: removing a note deactivates
    // the row and records who did it, it never destroys the authorship.
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    deletedBy: text("deleted_by").references(() => users.id),
    deletedByName: text("deleted_by_name"),
  },
  (t) => [
    index("sprint_notes_sprint_idx").on(t.sprintId, t.createdAt),
    index("sprint_notes_active_idx").on(t.deletedAt),
  ]
);

export type SprintNote = typeof sprintNotes.$inferSelect;
export type NewSprintNote = typeof sprintNotes.$inferInsert;

// ---------------------------------------------------------------------------
// Scheduled Processes — the "run this at midnight" table.
//
// One row is one standing instruction: WHAT to run (`process`, the key into
// the handler registry), WHAT it runs against (`target_id`), the message it
// carries, and WHEN it next comes due (`next_run_on`). The nightly cron reads
// every row whose next_run_on has arrived, runs its handler, and advances the
// row. Nothing else schedules anything — no per-row time of day, no cron
// expressions in the database.
//
// Two deliberate shapes:
//
//   * `process` is plain text, not a pg enum, so a second surface (bugs,
//     deliveries, a delay-tracker digest) becomes a handler in code rather
//     than a migration. registry.ts is the source of truth for real names.
//   * `next_run_on` is a materialized DATE rather than a cadence re-derived in
//     SQL each night, which makes "what's due" one indexed scan and keeps all
//     recurrence math in one tested function (recurrence.ts).
//
// Three ways a schedule can be inactive, and they mean different things:
// paused_at is a reversible human decision, stopped_at is terminal and system-
// decided (its target closed or was deleted, or it hit its end date), and
// deleted_at is the soft-delete idiom used by sprints and delay_logs so a
// removed schedule's run history stays readable.
// ---------------------------------------------------------------------------

export const scheduleFrequencyEnum = pgEnum("schedule_frequency", SCHEDULE_FREQUENCY_VALUES);

export const scheduledProcesses = pgTable(
  "scheduled_processes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    // Registry key — "sprint_progress_email" / "workstream_progress_email".
    process: text("process").notNull(),
    // What the process runs against; a sprint id or a workstream id today.
    // Not a foreign key: the column has to address rows in whichever table a
    // future process targets, and the handler resolves (and re-checks) it.
    targetId: uuid("target_id").notNull(),
    recipients: text("recipients")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    subject: text("subject").notNull(),
    message: text("message").notNull(),
    // Process-specific extras, for a handler that needs more than the mail
    // fields above. Nothing reads it yet.
    params: jsonb("params"),
    frequency: scheduleFrequencyEnum("frequency").notNull(),
    // 0–6, Sunday-first (JS getUTCDay). Weekly only.
    dayOfWeek: integer("day_of_week"),
    // 1–31, clamped to the month's real length at run time. Monthly only.
    dayOfMonth: integer("day_of_month"),
    // The whole scheduler, in one column: an IST calendar day.
    nextRunOn: date("next_run_on").notNull(),
    endsOn: date("ends_on"),
    lastRunOn: date("last_run_on"),
    pausedAt: timestamp("paused_at", { withTimezone: true }),
    pausedBy: text("paused_by").references(() => users.id),
    stoppedAt: timestamp("stopped_at", { withTimezone: true }),
    // target_closed | target_deleted | ended — see STOP_REASON_VALUES.
    stopReason: text("stop_reason"),
    createdBy: text("created_by")
      .notNull()
      .references(() => users.id),
    // Denormalized (the created_by_name idiom across sprints and deliveries)
    // so a scheduled mail can name its sender without joining users — the
    // midnight run has no session to read a name from.
    createdByName: text("created_by_name"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    deletedBy: text("deleted_by").references(() => users.id),
    deletedByName: text("deleted_by_name"),
  },
  (t) => [
    // The nightly query: everything due, still live. Partial, so the index
    // holds only rows that can actually come due.
    index("scheduled_processes_due_idx")
      .on(t.nextRunOn)
      .where(sql`paused_at IS NULL AND stopped_at IS NULL AND deleted_at IS NULL`),
    index("scheduled_processes_target_idx").on(t.process, t.targetId),
    index("scheduled_processes_creator_idx").on(t.createdBy),
  ]
);

// ---------------------------------------------------------------------------
// Scheduled Process Runs — one row per attempt, and the claim that makes the
// nightly run idempotent.
//
// The cron INSERTs its row (status "running") BEFORE doing any work, so the
// unique index below is what stops a double trigger — a retried webhook, two
// overlapping invocations — from mailing the same recipients twice: the second
// inserter conflicts and skips. The index is partial because "Run now" is a
// deliberate human action that may legitimately repeat on a day the cron has
// already covered.
//
// It doubles as the answer to the only question anyone asks a schedule list:
// did Monday's actually go out, and if not, why.
// ---------------------------------------------------------------------------

export const scheduledProcessRuns = pgTable(
  "scheduled_process_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    scheduleId: uuid("schedule_id")
      .notNull()
      .references(() => scheduledProcesses.id, { onDelete: "cascade" }),
    // The IST day this run is FOR (not when it happened) — that's what makes
    // "already done tonight" a uniqueness question.
    runOn: date("run_on").notNull(),
    // cron | manual
    trigger: text("trigger").notNull().default("cron"),
    // running | sent | failed | skipped
    status: text("status").notNull().default("running"),
    recipientCount: integer("recipient_count").notNull().default(0),
    // What actually went out, so the log survives a later edit to the schedule.
    subject: text("subject"),
    // Resend's ids for the message(s) this run sent — one per recipient chunk.
    // A successful send only means Resend ACCEPTED the mail; these ids are what
    // let us go back and ask what happened to it afterwards (delivered,
    // bounced, complained), which is the only honest answer to "did it arrive?".
    providerMessageIds: text("provider_message_ids")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    // The failure, or why a run was skipped.
    detail: text("detail"),
    durationMs: integer("duration_ms"),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [
    // "trigger" is quoted deliberately — drizzle quotes identifiers in the DDL
    // it generates, so a hand-written predicate has to as well.
    uniqueIndex("scheduled_process_runs_cron_day_idx")
      .on(t.scheduleId, t.runOn)
      .where(sql`"trigger" = 'cron'`),
    index("scheduled_process_runs_schedule_idx").on(t.scheduleId, t.startedAt),
  ]
);

export type ScheduledProcess = typeof scheduledProcesses.$inferSelect;
export type NewScheduledProcess = typeof scheduledProcesses.$inferInsert;
export type ScheduledProcessRun = typeof scheduledProcessRuns.$inferSelect;

// ---------------------------------------------------------------------------
// Test Case management (Phase 1: submission, snapshots, parsed cases, reviewers)
//
// One tc_set per Jira issue; every commit of a TC sheet is a new tc_round
// (round_no 1, 2, ...), so earlier rounds and their files stay downloadable.
// A Google Sheet is mutable, so each round stores a SNAPSHOT of what was
// reviewed (tc_files, kind 'testcases') alongside the sheet link it came from.
// ---------------------------------------------------------------------------

export const tcSourceEnum = pgEnum("tc_source", TC_SOURCE_VALUES);
export const tcRoundStatusEnum = pgEnum("tc_round_status", TC_ROUND_STATUS_VALUES);
export const tcFileKindEnum = pgEnum("tc_file_kind", TC_FILE_KIND_VALUES);
export const tcCategoryEnum = pgEnum("tc_category", TC_CATEGORY_VALUES);
export const tcPolarityEnum = pgEnum("tc_polarity", TC_POLARITY_VALUES);
export const tcPriorityEnum = pgEnum("tc_priority", TC_PRIORITY_VALUES);
export const tcSeverityEnum = pgEnum("tc_severity", TC_SEVERITY_VALUES);
export const tcReviewerStateEnum = pgEnum("tc_reviewer_state", TC_REVIEWER_STATE_VALUES);
export const tcCommentKindEnum = pgEnum("tc_comment_kind", TC_COMMENT_KIND_VALUES);
export const tcResultEnum = pgEnum("tc_result", TC_RESULT_VALUES);
export const tcSignoffRoleEnum = pgEnum("tc_signoff_role", TC_SIGNOFF_ROLE_VALUES);

export const tcSets = pgTable(
  "tc_sets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    issueId: uuid("issue_id")
      .notNull()
      .references(() => jiraIssues.id, { onDelete: "cascade" }),
    // Denormalized for project-wise analytics without joining through the issue.
    projectId: uuid("project_id")
      .notNull()
      .references(() => jiraProjects.id, { onDelete: "cascade" }),
    createdBy: text("created_by")
      .notNull()
      .references(() => users.id),
    createdByName: text("created_by_name"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("tc_sets_issue_idx").on(t.issueId),
    index("tc_sets_project_idx").on(t.projectId),
  ]
);

export const tcFiles = pgTable(
  "tc_files",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    setId: uuid("set_id")
      .notNull()
      .references(() => tcSets.id, { onDelete: "cascade" }),
    kind: tcFileKindEnum("kind").notNull(),
    roundNo: integer("round_no").notNull(),
    // Object key in the bucket (or the local dev store); the file name carries
    // project, feature, Jira ID, user and date/time (see lib/test-cases/filenames.ts).
    storageKey: text("storage_key").notNull(),
    fileName: text("file_name").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    uploadedBy: text("uploaded_by")
      .notNull()
      .references(() => users.id),
    uploadedByName: text("uploaded_by_name"),
    uploadedAt: timestamp("uploaded_at", { withTimezone: true }).notNull().defaultNow(),
    // Fingerprint of the item's tabs' content (see content-hash.ts). Only used to recognise unchanged
    // content again; files are never shared between rounds or items.
    contentHash: text("content_hash"),
  },
  (t) => [index("tc_files_set_idx").on(t.setId, t.roundNo)]
);

export const tcRounds = pgTable(
  "tc_rounds",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    setId: uuid("set_id")
      .notNull()
      .references(() => tcSets.id, { onDelete: "cascade" }),
    roundNo: integer("round_no").notNull(),
    source: tcSourceEnum("source").notNull(),
    // Set only for source 'google_sheet': the live sheet this round was read
    // from (the stored snapshot is what was actually reviewed).
    sheetUrl: text("sheet_url"),
    spreadsheetId: text("spreadsheet_id"),
    // First chosen tab (kept for older readers); `sheetTabs` is the full list.
    sheetTab: text("sheet_tab"),
    // Every tab of the workbook that makes up this item's test cases.
    sheetTabs: jsonb("sheet_tabs").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    // The snapshot xlsx of exactly what was committed.
    snapshotFileId: uuid("snapshot_file_id").references(() => tcFiles.id, { onDelete: "set null" }),
    notes: text("notes"),
    tcCount: integer("tc_count").notNull(),
    status: tcRoundStatusEnum("status").notNull().default("in_review"),
    committedBy: text("committed_by")
      .notNull()
      .references(() => users.id),
    committedByName: text("committed_by_name"),
    committedAt: timestamp("committed_at", { withTimezone: true }).notNull().defaultNow(),
    // SHA-256 of the raw uploaded .xlsx (Excel source only): recognises the same workbook on other items.
    sourceHash: text("source_hash"),
    // Which tabs and rows of the shared sheet this round reviewed (see lib/test-cases/scope.ts RoundScope).
    // NULL on rounds from before this existed: they reviewed every row of their tabs.
    scope: jsonb("scope").$type<RoundScope>(),
  },
  (t) => [
    uniqueIndex("tc_rounds_set_round_idx").on(t.setId, t.roundNo),
    index("tc_rounds_source_hash_idx").on(t.sourceHash),
  ]
);

export const tcCases = pgTable(
  "tc_cases",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    roundId: uuid("round_id")
      .notNull()
      .references(() => tcRounds.id, { onDelete: "cascade" }),
    rowNo: integer("row_no").notNull(),
    // The tab this case came from (an item can have several).
    sheetTab: text("sheet_tab").notNull().default(""),
    // The ID as typed in the sheet (IDs restart in every section of a tab)...
    tcCode: text("tc_code").notNull(),
    // ...and the unique key used to match results: tab::section/ID (the section
    // only when the tab has several).
    tcKey: text("tc_key").notNull(),
    section: text("section"),
    sectionNo: integer("section_no").notNull().default(1),
    title: text("title").notNull().default(""),
    module: text("module"),
    polarity: tcPolarityEnum("polarity"),
    category: tcCategoryEnum("category").notNull(),
    severity: tcSeverityEnum("severity"),
    priority: tcPriorityEnum("priority"),
    preconditions: text("preconditions").notNull().default(""),
    steps: text("steps").notNull().default(""),
    expected: text("expected").notNull().default(""),
    shareWithClient: boolean("share_with_client"),
    // Statuses as they were in the committed sheet (the raw text is kept in
    // `raw`); sign-off phases read these per role.
    devStatus: text("dev_status").notNull().default(""),
    devRemarks: text("dev_remarks").notNull().default(""),
    baReview: text("ba_review").notNull().default(""),
    baRemarks: text("ba_remarks").notNull().default(""),
    testerStatus: text("tester_status").notNull().default(""),
    testerRemarks: text("tester_remarks").notNull().default(""),
    testerMeta: text("tester_meta").notNull().default(""),
    raw: jsonb("raw").$type<Record<string, string>>().notNull().default(sql`'{}'::jsonb`),
  },
  (t) => [
    uniqueIndex("tc_cases_round_key_idx").on(t.roundId, t.tcKey),
    index("tc_cases_round_idx").on(t.roundId, t.rowNo),
  ]
);

export const tcReviewers = pgTable(
  "tc_reviewers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    roundId: uuid("round_id")
      .notNull()
      .references(() => tcRounds.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    name: text("name"),
    state: tcReviewerStateEnum("state").notNull().default("pending"),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    // The round the current decision was made in; lower than this round's
    // number when the decision was carried over from an earlier round.
    decidedRoundNo: integer("decided_round_no"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("tc_reviewers_round_email_idx").on(t.roundId, t.email),
    index("tc_reviewers_email_idx").on(t.email),
  ]
);

// Reviewer feedback: comments on the round as a whole (case_id null) or on one
// test case, plus the note a reviewer attaches to Approve / Request changes.
// Authors are stored as email + name, not a users FK: reviewers come from the
// Keka directory and may never have signed in to Flux.
export const tcReviewComments = pgTable(
  "tc_review_comments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    roundId: uuid("round_id")
      .notNull()
      .references(() => tcRounds.id, { onDelete: "cascade" }),
    caseId: uuid("case_id").references(() => tcCases.id, { onDelete: "cascade" }),
    kind: tcCommentKindEnum("kind").notNull().default("comment"),
    body: text("body").notNull().default(""),
    authorEmail: text("author_email").notNull(),
    authorName: text("author_name"),
    resolved: boolean("resolved").notNull().default(false),
    resolvedBy: text("resolved_by"),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    // Resolved by an override rather than by being addressed.
    waived: boolean("waived").notNull().default(false),
    // 'reviewer' | 'llm' | 'system' (TC_FEEDBACK_SOURCE_VALUES).
    source: text("source").notNull().default("reviewer"),
    // Override entries list who/what was waived.
    meta: jsonb("meta").$type<Record<string, unknown>>(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("tc_review_comments_round_idx").on(t.roundId, t.createdAt),
    index("tc_review_comments_case_idx").on(t.caseId),
  ]
);

// Sign-off: the developer and the tester each submit the TC sheet again with
// their status column filled in. Every submission is kept (history); the
// latest one per role and round is what counts. Results are stored per case so
// analytics can be recomputed without re-reading any sheet.
export const tcSignoffs = pgTable(
  "tc_signoffs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    setId: uuid("set_id")
      .notNull()
      .references(() => tcSets.id, { onDelete: "cascade" }),
    // The approved round this sign-off is against.
    roundId: uuid("round_id")
      .notNull()
      .references(() => tcRounds.id, { onDelete: "cascade" }),
    role: tcSignoffRoleEnum("role").notNull(),
    source: tcSourceEnum("source").notNull(),
    sheetUrl: text("sheet_url"),
    spreadsheetId: text("spreadsheet_id"),
    sheetTab: text("sheet_tab"),
    fileId: uuid("file_id").references(() => tcFiles.id, { onDelete: "set null" }),
    notes: text("notes"),
    passCount: integer("pass_count").notNull().default(0),
    failCount: integer("fail_count").notNull().default(0),
    blockedCount: integer("blocked_count").notNull().default(0),
    notRunCount: integer("not_run_count").notNull().default(0),
    // Tester name / date / app version as written in the sheet.
    meta: text("meta").notNull().default(""),
    committedBy: text("committed_by")
      .notNull()
      .references(() => users.id),
    committedByName: text("committed_by_name"),
    committedAt: timestamp("committed_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("tc_signoffs_round_role_idx").on(t.roundId, t.role, t.committedAt)]
);

export const tcResults = pgTable(
  "tc_results",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    signoffId: uuid("signoff_id")
      .notNull()
      .references(() => tcSignoffs.id, { onDelete: "cascade" }),
    caseId: uuid("case_id")
      .notNull()
      .references(() => tcCases.id, { onDelete: "cascade" }),
    result: tcResultEnum("result").notNull(),
    remark: text("remark").notNull().default(""),
  },
  (t) => [
    uniqueIndex("tc_results_signoff_case_idx").on(t.signoffId, t.caseId),
    index("tc_results_case_idx").on(t.caseId),
  ]
);

// Derived, one row per set: the numbers every surface (row chips, hover cards,
// details page, TC Board) reads. Rewritten by recomputeSetStats whenever an
// input changes. The scalar columns are for filtering/aggregating in SQL; the
// full breakdown (splits, quality components, caps) is in `stats`.
export const tcSetStats = pgTable(
  "tc_set_stats",
  {
    setId: uuid("set_id")
      .primaryKey()
      .references(() => tcSets.id, { onDelete: "cascade" }),
    // Denormalized so summaries can be fetched by issue without a join.
    issueId: uuid("issue_id")
      .notNull()
      .references(() => jiraIssues.id, { onDelete: "cascade" }),
    projectId: uuid("project_id")
      .notNull()
      .references(() => jiraProjects.id, { onDelete: "cascade" }),
    // The latest round these numbers describe.
    roundId: uuid("round_id")
      .notNull()
      .references(() => tcRounds.id, { onDelete: "cascade" }),
    roundNo: integer("round_no").notNull(),
    roundStatus: tcRoundStatusEnum("round_status").notNull(),
    tcCount: integer("tc_count").notNull(),
    quality: integer("quality").notNull(),
    executionScore: integer("execution_score").notNull(),
    confidence: integer("confidence").notNull(),
    readiness: text("readiness").notNull(),
    devSigned: boolean("dev_signed").notNull().default(false),
    testerSigned: boolean("tester_signed").notNull().default(false),
    passCount: integer("pass_count").notNull().default(0),
    failCount: integer("fail_count").notNull().default(0),
    blockedCount: integer("blocked_count").notNull().default(0),
    notRunCount: integer("not_run_count").notNull().default(0),
    reviewersTotal: integer("reviewers_total").notNull().default(0),
    reviewersApproved: integer("reviewers_approved").notNull().default(0),
    feedbackTotal: integer("feedback_total").notNull().default(0),
    feedbackOpen: integer("feedback_open").notNull().default(0),
    feedbackWaived: integer("feedback_waived").notNull().default(0),
    changeRequestsTotal: integer("change_requests_total").notNull().default(0),
    overridesTotal: integer("overrides_total").notNull().default(0),
    roundCount: integer("round_count").notNull().default(1),
    stats: jsonb("stats").notNull(),
    computedAt: timestamp("computed_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("tc_set_stats_issue_idx").on(t.issueId),
    index("tc_set_stats_project_idx").on(t.projectId),
  ]
);

export type TcSet = typeof tcSets.$inferSelect;
export type TcRound = typeof tcRounds.$inferSelect;
export type TcFile = typeof tcFiles.$inferSelect;
export type TcCaseRow = typeof tcCases.$inferSelect;
export type TcReviewer = typeof tcReviewers.$inferSelect;
export type TcReviewComment = typeof tcReviewComments.$inferSelect;
export type TcSignoff = typeof tcSignoffs.$inferSelect;
export type TcSetStatsRow = typeof tcSetStats.$inferSelect;

// Audit of an admin deleting an item's test cases and history (a wrong sheet or
// link). Only the fact and the counts are kept, never the deleted content.
// `storageKeys` lists the stored files so any that could not be removed from
// the bucket can be cleaned up later.
export const tcDeletions = pgTable(
  "tc_deletions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    // No FK: the issue may later be removed from Flux too.
    issueId: uuid("issue_id").notNull(),
    jiraKey: text("jira_key").notNull(),
    projectId: uuid("project_id").notNull(),
    reason: text("reason").notNull(),
    deletedBy: text("deleted_by").notNull(),
    deletedByName: text("deleted_by_name"),
    roundCount: integer("round_count").notNull().default(0),
    caseCount: integer("case_count").notNull().default(0),
    fileCount: integer("file_count").notNull().default(0),
    signoffCount: integer("signoff_count").notNull().default(0),
    commentCount: integer("comment_count").notNull().default(0),
    storageKeys: jsonb("storage_keys").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    storageFailures: integer("storage_failures").notNull().default(0),
    deletedAt: timestamp("deleted_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("tc_deletions_issue_idx").on(t.issueId, t.deletedAt)]
);

// One bucket folder per project for all of its test-case files. Chosen the first
// time the project stores a file (from its name, with the Jira key added if
// another project already took that name) and never changed, so renaming the
// project doesn't split its files.
export const tcProjectFolders = pgTable(
  "tc_project_folders",
  {
    projectId: uuid("project_id")
      .primaryKey()
      .references(() => jiraProjects.id, { onDelete: "cascade" }),
    folder: text("folder").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("tc_project_folders_folder_idx").on(t.folder)]
);

// One AI review run on a round. Runs are recorded whether or not they produce findings, so the page can show
// "running / failed / done", cost can be audited, and a second click while one is running returns that run.
// At most one run per round is `running` (partial unique index).
export const tcAiReviews = pgTable(
  "tc_ai_reviews",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    roundId: uuid("round_id")
      .notNull()
      .references(() => tcRounds.id, { onDelete: "cascade" }),
    setId: uuid("set_id")
      .notNull()
      .references(() => tcSets.id, { onDelete: "cascade" }),
    // 'running' | 'succeeded' | 'failed' | 'superseded' (a newer round arrived while it ran; nothing was saved)
    status: text("status").notNull().default("running"),
    // 'auto' (after a submission) | 'manual' (someone pressed Run)
    trigger: text("trigger").notNull(),
    requestedBy: text("requested_by"),
    model: text("model").notNull(),
    promptVersion: integer("prompt_version").notNull(),
    findingCount: integer("finding_count").notNull().default(0),
    inputTokens: integer("input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    summary: text("summary"),
    error: text("error"),
    // The knowledge pages this run was given: [{ id, title, version, hash, stale }].
    knowledge: jsonb("knowledge").$type<{ id: string; title: string; version: number; hash: string; stale: boolean }[]>().notNull().default(sql`'[]'::jsonb`),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [
    index("tc_ai_reviews_round_idx").on(t.roundId, t.startedAt),
    uniqueIndex("tc_ai_reviews_one_running_idx").on(t.roundId).where(sql`${t.status} = 'running'`),
  ]
);

// The AI review's guidelines library: Confluence pages (testing standards, the detailed flows of the code bases,
// module and dependency maps) managed centrally by admins, not by any project. A page marked `is_general` is used in
// every project's reviews; any other page is used only in the projects that selected it (tc_ai_project_guidelines).
// The text is fetched and cached here, so a run never waits on Confluence and keeps working if it is down; it is
// refreshed when stale or on request. `credentials_project_id` names the project whose Jira account (the same
// Atlassian site serves Confluence) reads the page.
export const tcAiKnowledgePages = pgTable(
  "tc_ai_knowledge_pages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    credentialsProjectId: uuid("credentials_project_id").references(() => jiraProjects.id, { onDelete: "set null" }),
    isGeneral: boolean("is_general").notNull().default(false),
    url: text("url").notNull(),
    pageId: text("page_id").notNull(),
    title: text("title").notNull(),
    bodyText: text("body_text").notNull().default(""),
    version: integer("version").notNull().default(0),
    contentHash: text("content_hash").notNull().default(""),
    truncated: boolean("truncated").notNull().default(false),
    fetchedAt: timestamp("fetched_at", { withTimezone: true }),
    lastError: text("last_error"),
    enabled: boolean("enabled").notNull().default(true),
    // Added with "also add all pages below it": new pages created under this one later are added to the library
    // automatically (see syncSectionChildren). Children themselves are plain pages.
    syncChildren: boolean("sync_children").notNull().default(false),
    // Reading order and importance: lower comes first. When the pages in use are more than a review can carry,
    // the ones further down are left out whole.
    priority: integer("priority").notNull().default(0),
    childrenSyncedAt: timestamp("children_synced_at", { withTimezone: true }),
    addedBy: text("added_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("tc_ai_knowledge_page_id_idx").on(t.pageId)]
);

// Which non-general library pages a project's reviews use.
export const tcAiProjectGuidelines = pgTable(
  "tc_ai_project_guidelines",
  {
    projectId: uuid("project_id")
      .notNull()
      .references(() => jiraProjects.id, { onDelete: "cascade" }),
    guidelineId: uuid("guideline_id")
      .notNull()
      .references(() => tcAiKnowledgePages.id, { onDelete: "cascade" }),
    selectedBy: text("selected_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.guidelineId] })]
);

// Whether the AI service is usable right now, one row. Updated by every AI run (and the admin's "Check now"):
// `paused` when the quota/balance is used up or the key is rejected (auto reviews are then skipped, not attempted,
// until `retry_at`), `degraded` after repeated transient failures, otherwise `ok`. Shown as a banner in Flux.
export const tcAiStatus = pgTable("tc_ai_status", {
  id: text("id").primaryKey().default("minimax"),
  // 'ok' | 'degraded' | 'paused'
  state: text("state").notNull().default("ok"),
  // 'quota' | 'auth' | 'rate_limited' | 'unavailable' | null
  reason: text("reason"),
  message: text("message"),
  failureStreak: integer("failure_streak").notNull().default(0),
  since: timestamp("since", { withTimezone: true }).notNull().defaultNow(),
  lastOkAt: timestamp("last_ok_at", { withTimezone: true }),
  lastFailureAt: timestamp("last_failure_at", { withTimezone: true }),
  // While paused, the earliest time an automatic review may try the service again.
  retryAt: timestamp("retry_at", { withTimezone: true }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

// The one shared Google account Flux reads Google Sheets with (a dedicated account in the company's Google domain,
// connected once by an admin). Anything shared with the domain, or with that account, can be read without each person
// connecting their own Google. Tokens are encrypted at rest; one row (id 'sheets').
export const googleSharedReader = pgTable("google_shared_reader", {
  id: text("id").primaryKey().default("sheets"),
  email: text("email").notNull(),
  accessToken: text("access_token").notNull(),
  refreshToken: text("refresh_token").notNull(),
  tokenExpiresAt: timestamp("token_expires_at", { withTimezone: true }),
  scopes: text("scopes").notNull().default(""),
  connectedBy: text("connected_by").notNull(),
  connectedAt: timestamp("connected_at", { withTimezone: true }).notNull().defaultNow(),
  lastOkAt: timestamp("last_ok_at", { withTimezone: true }),
  // Set when Google refuses the refresh token (revoked, expired): the admin has to connect again.
  lastError: text("last_error"),
});

// ---------------------------------------------------------------------------
// Support tickets & the daily client support report
//
// Per-project settings, Flux-side ticket metadata (category, first response,
// impact, ETA), the client/Salescode ownership timeline used for SLA counting,
// and one built report per project per IST day (held until approved and sent).
// ---------------------------------------------------------------------------

export const supportCategoryEnum = pgEnum("support_category", SUPPORT_CATEGORIES);
export const supportOwnerSideEnum = pgEnum("support_owner_side", ["salescode", "client"]);
export const supportReportStatusEnum = pgEnum("support_report_status", [
  "awaiting_approval",
  "sending",
  "sent",
  "failed",
  "lapsed",
]);

export const supportReportSettings = pgTable("support_report_settings", {
  projectId: uuid("project_id")
    .primaryKey()
    .references(() => jiraProjects.id, { onDelete: "cascade" }),
  enabled: boolean("enabled").notNull().default(false),
  // Jira label that marks a support ticket. Default "external" (user decision, 2026-11-20).
  supportLabel: text("support_label").notNull().default("external"),
  // 'mtd' | 'ytd' | 'custom'
  periodMode: text("period_mode").notNull().default("mtd"),
  periodStart: date("period_start"),
  toEmails: text("to_emails")
    .array()
    .notNull()
    .default(sql`'{}'::text[]`),
  ccEmails: text("cc_emails")
    .array()
    .notNull()
    .default(sql`'{}'::text[]`),
  approverUserIds: text("approver_user_ids")
    .array()
    .notNull()
    .default(sql`'{}'::text[]`),
  sharedBy: text("shared_by").notNull().default("L2 Support"),
  sla: jsonb("sla").$type<SlaTargets>().notNull(),
  // IANA timezone of the client (user decision, 2026-11-21): sets the report
  // day, the 17:00 build time, how office hours are read, and every time typed
  // or shown for the project's support tickets.
  timeZone: text("time_zone").notNull().default("Asia/Kolkata"),
  // Client name for the email subject / attachment ("" = the project name),
  // the subject template, and the schedule (user decision, 2026-11-25).
  clientName: text("client_name").notNull().default(""),
  subjectTemplate: text("subject_template").notNull().default("Issue Report — Daily Update | {client} | {date}"),
  // 'daily' | 'weekly'
  frequency: text("frequency").notNull().default("daily"),
  // Weekly build day, Sunday-first (5 = Friday).
  weeklyDay: integer("weekly_day").notNull().default(5),
  // Office hours (HH:MM in time_zone) and working days (Sunday-first) for SLA counting.
  workStart: text("work_start").notNull().default("10:00"),
  workEnd: text("work_end").notNull().default("19:00"),
  workDays: integer("work_days")
    .array()
    .notNull()
    .default(sql`'{1,2,3,4,5}'::integer[]`),
  updatedBy: text("updated_by").references(() => users.id),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const supportTickets = pgTable(
  "support_tickets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    issueId: uuid("issue_id")
      .notNull()
      .unique()
      .references(() => jiraIssues.id, { onDelete: "cascade" }),
    projectId: uuid("project_id")
      .notNull()
      .references(() => jiraProjects.id, { onDelete: "cascade" }),
    category: supportCategoryEnum("category"),
    ownerSide: supportOwnerSideEnum("owner_side").notNull().default("salescode"),
    firstRespondedAt: timestamp("first_responded_at", { withTimezone: true }),
    usersReported: integer("users_reported"),
    usersImpacted: integer("users_impacted"),
    eta: date("eta"),
    // When the client actually raised the ticket (may predate Jira creation).
    // Effective raised time = raised_at ?? jira_issues.jira_created_at.
    raisedAt: timestamp("raised_at", { withTimezone: true }),
    // RCA shared with the client; the report's RCA counts read only this.
    rcaShared: boolean("rca_shared").notNull().default(false),
    // Flux override of the closing time (user decision, 2026-11-25). When set the
    // ticket counts as closed at this instant, whatever its Jira status; null =
    // the Jira closing time (completed_at of a Done/Cancelled issue).
    closedAt: timestamp("closed_at", { withTimezone: true }),
    updatedBy: text("updated_by").references(() => users.id),
    updatedByName: text("updated_by_name"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("support_tickets_project_idx").on(t.projectId)]
);

export const supportTicketOwnershipEvents = pgTable(
  "support_ticket_ownership_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    issueId: uuid("issue_id")
      .notNull()
      .references(() => jiraIssues.id, { onDelete: "cascade" }),
    side: supportOwnerSideEnum("side").notNull(),
    // When the ball changed sides (editable); createdAt is when the row was logged.
    at: timestamp("at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    byUser: text("by_user").references(() => users.id),
    byName: text("by_name"),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    deletedBy: text("deleted_by").references(() => users.id),
    deletedByName: text("deleted_by_name"),
  },
  (t) => [index("support_ticket_ownership_events_issue_idx").on(t.issueId, t.at)]
);

export const supportReports = pgTable(
  "support_reports",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id")
      .notNull()
      .references(() => jiraProjects.id, { onDelete: "cascade" }),
    // The IST day this report is FOR.
    reportDate: date("report_date").notNull(),
    status: supportReportStatusEnum("status").notNull().default("awaiting_approval"),
    data: jsonb("data").$type<SupportReportData>().notNull(),
    builtAt: timestamp("built_at", { withTimezone: true }).notNull().defaultNow(),
    // Null when built by the scheduler rather than a person.
    builtBy: text("built_by"),
    builtByName: text("built_by_name"),
    approvedBy: text("approved_by"),
    approvedByName: text("approved_by_name"),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    recipientsTo: text("recipients_to").array(),
    recipientsCc: text("recipients_cc").array(),
    providerMessageId: text("provider_message_id"),
    error: text("error"),
    // Set once by the 17:00 cron when it claims the "ready for approval" notice,
    // so the notice goes out at most once per report. Manual builds never set it.
    approversNotifiedAt: timestamp("approvers_notified_at", { withTimezone: true }),
  },
  (t) => [uniqueIndex("support_reports_project_date_idx").on(t.projectId, t.reportDate)]
);

export type SupportReportSettings = typeof supportReportSettings.$inferSelect;
export type SupportTicket = typeof supportTickets.$inferSelect;
export type SupportTicketOwnershipEvent = typeof supportTicketOwnershipEvents.$inferSelect;
export type SupportReport = typeof supportReports.$inferSelect;

// ---------------------------------------------------------------------------
// External API tokens — long-lived (no expiry) bearer tokens a superuser mints
// so other apps can call the curated /api/v1 endpoints server-to-server. Only
// a SHA-256 hash is stored; the plaintext is shown once at creation. A token
// stops working only when revoked. See src/lib/auth/api-token.ts.
// ---------------------------------------------------------------------------
export const apiTokens = pgTable(
  "api_tokens",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    // Human label, e.g. "Delivery dashboard".
    name: text("name").notNull(),
    // hex SHA-256 of the full token string.
    tokenHash: text("token_hash").notNull(),
    // First characters of the token (e.g. "flx_AbCd1234") so a superuser can
    // tell tokens apart without the secret.
    tokenPrefix: text("token_prefix").notNull(),
    // Endpoint scopes granted (keys of EXPOSED_ENDPOINTS, e.g. "bugs:read").
    scopes: text("scopes").array().notNull(),
    // jira_projects ids the token may read; null = every project.
    projectIds: uuid("project_ids").array(),
    createdBy: text("created_by").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    // Throttled to one write per few minutes (see api-token.ts).
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    // Set = revoked; the token is rejected from then on.
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    revokedBy: text("revoked_by").references(() => users.id),
  },
  (t) => [uniqueIndex("api_tokens_token_hash_idx").on(t.tokenHash)]
);

// ---------------------------------------------------------------------------
// Discover — Tool Showcases: developers share the internal tools they built.
// Design: docs/discover/CONTEXT.md and docs/discover/adr/.
// ---------------------------------------------------------------------------

const tsvector = customType<{ data: string }>({
  dataType() {
    return "tsvector";
  },
});

export const showcases = pgTable(
  "showcases",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    // Authoritative short id used in URLs: /discover/<slug>-<shortId>.
    shortId: text("short_id").notNull(),
    // Derived from the title on every save; stale slugs redirect.
    slug: text("slug").notNull(),
    title: text("title").notNull().default(""),
    tagline: text("tagline").notNull().default(""),
    body: text("body").notNull().default(""), // markdown
    coverImageId: uuid("cover_image_id"),
    repoUrl: text("repo_url"),
    liveUrl: text("live_url"),
    demoVideoUrl: text("demo_video_url"),
    // Normalised lowercase-kebab tags.
    tags: text("tags").array().notNull().default(sql`'{}'::text[]`),
    status: text("status", { enum: ["draft", "published"] }).notNull().default("draft"),
    // Set when an admin takes the showcase down (it goes back to draft);
    // cleared when the author republishes.
    takenDownReason: text("taken_down_reason"),
    takenDownBy: text("taken_down_by").references(() => users.id, { onDelete: "set null" }),
    takenDownAt: timestamp("taken_down_at", { withTimezone: true }),
    authorId: text("author_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    // First publish; kept across unpublish/republish so "Newest" is stable.
    publishedAt: timestamp("published_at", { withTimezone: true }),
    // Last content edit (autosave); drives "Updated <date>".
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    searchVector: tsvector("search_vector").generatedAlwaysAs(
      sql`setweight(to_tsvector('english', coalesce(title, '')), 'A') || setweight(to_tsvector('english', coalesce(tagline, '')), 'B') || setweight(to_tsvector('english', coalesce(body, '')), 'C')`
    ),
  },
  (t) => [
    uniqueIndex("showcases_short_id_idx").on(t.shortId),
    index("showcases_author_idx").on(t.authorId),
    index("showcases_status_published_idx").on(t.status, t.publishedAt),
    index("showcases_tags_gin_idx").using("gin", t.tags),
    index("showcases_search_gin_idx").using("gin", t.searchVector),
  ]
);

export type Showcase = typeof showcases.$inferSelect;
export type NewShowcase = typeof showcases.$inferInsert;

// Images uploaded to ImageKit while editing a showcase (cover or inline). Bytes
// live in ImageKit only, as private files. showcase_id is SET NULL on delete so
// the nightly cleanup can still find and remove the ImageKit file (cascade
// would orphan it forever).
export const showcaseImages = pgTable(
  "showcase_images",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    showcaseId: uuid("showcase_id").references(() => showcases.id, { onDelete: "set null" }),
    uploaderId: text("uploader_id").references(() => users.id, { onDelete: "set null" }),
    // ImageKit file path (e.g. /discover/<showcaseId>/<imageId>.png), or the
    // local dev store key.
    storageKey: text("storage_key").notNull(),
    // ImageKit fileId, needed to delete the file. Null until upload is verified
    // and always null for the local dev store.
    providerFileId: text("provider_file_id"),
    contentType: text("content_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    // Null until the browser's upload is verified by the complete step.
    uploadedAt: timestamp("uploaded_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("showcase_images_showcase_idx").on(t.showcaseId),
    index("showcase_images_created_idx").on(t.createdAt),
  ]
);

export type ShowcaseImage = typeof showcaseImages.$inferSelect;

export const showcaseUpvotes = pgTable(
  "showcase_upvotes",
  {
    showcaseId: uuid("showcase_id")
      .notNull()
      .references(() => showcases.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.showcaseId, t.userId] }),
    index("showcase_upvotes_user_idx").on(t.userId),
  ]
);

// One level of threading: parent_id points at a top-level comment; replies to
// replies are rejected in the service layer.
export const showcaseComments = pgTable(
  "showcase_comments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    showcaseId: uuid("showcase_id")
      .notNull()
      .references(() => showcases.id, { onDelete: "cascade" }),
    parentId: uuid("parent_id").references((): AnyPgColumn => showcaseComments.id, {
      onDelete: "cascade",
    }),
    authorId: text("author_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    body: text("body").notNull(), // markdown, no images
    editedAt: timestamp("edited_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("showcase_comments_showcase_idx").on(t.showcaseId, t.createdAt),
    index("showcase_comments_parent_idx").on(t.parentId),
  ]
);

export type ShowcaseComment = typeof showcaseComments.$inferSelect;

// ---------------------------------------------------------------------------------------------
// Release notes of a movement: one DOCUMENT per selection of Jiras, each with REVISIONS (1 = written by Flux, 2+ = edited by a person).
// The .docx files live in the object store (S3 in production); these rows keep the content and the file keys.
// ---------------------------------------------------------------------------------------------
export const deliveryReleaseNotes = pgTable(
  "delivery_release_notes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    deliveryId: uuid("delivery_id")
      .notNull()
      .references(() => deliveries.id, { onDelete: "cascade" }),
    movementId: uuid("movement_id")
      .notNull()
      .references(() => deliveryMovements.id, { onDelete: "cascade" }),
    label: text("label").notNull(),
    releaseDate: date("release_date").notNull(),
    // The Jiras the document was made from (the selection), for "use these Jiras again" and the list.
    jiraKeys: text("jira_keys")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    createdBy: text("created_by").references(() => users.id),
    createdByName: text("created_by_name"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    currentRevision: integer("current_revision").notNull().default(1),
  },
  (t) => [index("delivery_release_notes_movement_idx").on(t.movementId, t.createdAt)]
);

export const deliveryReleaseNoteRevisions = pgTable(
  "delivery_release_note_revisions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    releaseNoteId: uuid("release_note_id")
      .notNull()
      .references(() => deliveryReleaseNotes.id, { onDelete: "cascade" }),
    rev: integer("rev").notNull(),
    // 'generated' (written by Flux) | 'edited' (saved by a person).
    kind: text("kind").notNull(),
    content: jsonb("content").$type<ReleaseNotesContent>().notNull(),
    fileKey: text("file_key").notNull(),
    fileName: text("file_name").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    createdBy: text("created_by").references(() => users.id),
    createdByName: text("created_by_name"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("delivery_release_note_revisions_note_rev_idx").on(t.releaseNoteId, t.rev)]
);

// What a delete leaves behind: who, when, how many files; never the content. No foreign keys (the rows it describes are gone).
export const deliveryReleaseNoteDeletions = pgTable("delivery_release_note_deletions", {
  id: uuid("id").primaryKey().defaultRandom(),
  deliveryId: uuid("delivery_id").notNull(),
  movementId: uuid("movement_id").notNull(),
  label: text("label").notNull(),
  deletedBy: text("deleted_by"),
  deletedByName: text("deleted_by_name"),
  deletedAt: timestamp("deleted_at", { withTimezone: true }).notNull().defaultNow(),
  revisions: integer("revisions").notNull(),
  files: integer("files").notNull(),
  // Storage keys that could not be removed from the bucket (retry by hand).
  failedKeys: text("failed_keys")
    .array()
    .notNull()
    .default(sql`'{}'::text[]`),
});

export type DeliveryReleaseNote = typeof deliveryReleaseNotes.$inferSelect;
export type DeliveryReleaseNoteRevision = typeof deliveryReleaseNoteRevisions.$inferSelect;

// ---------------------------------------------------------------------------
// Pages — hosted single-file HTML pages, served sandboxed at /p/<slug>.
// Overview and security model: docs/pages/README.md.
// ---------------------------------------------------------------------------

export const hostedPages = pgTable(
  "hosted_pages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    // Stable link name (/p/<slug>): lowercase-kebab, 3–60 chars, never changes.
    slug: text("slug").notNull(),
    title: text("title").notNull(),
    description: text("description"),
    // The whole self-contained HTML file (UTF-8, ≤ 2 MB; see src/lib/pages/core.ts).
    html: text("html").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    ownerEmail: text("owner_email")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    // Last HTML replace or title/description edit.
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    // Set when an admin takes the page down (it then 404s); cleared on restore.
    takenDownAt: timestamp("taken_down_at", { withTimezone: true }),
    takenDownBy: text("taken_down_by").references(() => users.id, { onDelete: "set null" }),
  },
  (t) => [
    uniqueIndex("hosted_pages_slug_idx").on(t.slug),
    index("hosted_pages_owner_idx").on(t.ownerEmail),
    index("hosted_pages_updated_at_idx").on(t.updatedAt),
  ]
);

export type HostedPage = typeof hostedPages.$inferSelect;
