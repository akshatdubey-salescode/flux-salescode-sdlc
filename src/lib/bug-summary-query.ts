import { and, eq, or, sql, type SQL } from "drizzle-orm";
import { cacheLife, cacheTag } from "next/cache";
import { KEKA_DIRECTORY_TAG } from "@/lib/keka/cache-tags";
import { db } from "@/lib/db";
import { jiraIssues, jiraProjects, projectStatusMappings } from "@/lib/db/schema";
import { loadAccountIdEmailMap } from "@/lib/jira/identity";
import { loadKekaDirectory } from "@/lib/keka/directory";
import {
  extractIssueOwnerEmail,
  extractIssueOwnerName,
  normalizeEmail,
} from "@/lib/jira/scorecard-fields";
import { rcaSummary } from "@/lib/jira/rca";
import { FRESHDESK_CUSTOM_FIELD } from "@/lib/freshdesk/sync";
import {
  BUG_ISSUE_TYPES,
  BUG_INVALID_STATUSES,
  normalizeStatus,
} from "@/lib/scorecard/config";
import {
  resolveEnvironment,
  priorityBucket,
  isDoneOrCancelled,
  bugEndDate,
  MISSING_ISSUE_OWNER,
  type BugRow,
} from "@/lib/bug-summary";

// Bug-family issue types only (bug / defect / sub-bug), case-insensitive.
const bugTypeCondition = sql`lower(trim(${jiraIssues.issueType})) in (${sql.join(
  [...BUG_ISSUE_TYPES].map((t) => sql`${t}`),
  sql`, `
)})`;

/** Restrict to bugs created within an inclusive YYYY-MM-DD range. */
export function dateRangeConditions(start: string, end: string): SQL[] {
  return [
    sql`${jiraIssues.jiraCreatedAt} is not null`,
    sql`${jiraIssues.jiraCreatedAt}::date >= ${start}::date`,
    sql`${jiraIssues.jiraCreatedAt}::date <= ${end}::date`,
  ];
}

/** All accountIds we know for the given emails (reverse of the identity map). */
async function accountIdsForEmails(emails: string[]): Promise<string[]> {
  const want = new Set(emails.map((e) => e.toLowerCase()));
  const map = await loadAccountIdEmailMap(); // accountId -> email
  const out: string[] = [];
  for (const [accountId, email] of map) {
    if (want.has(email)) out.push(accountId);
  }
  return out;
}

/**
 * SQL candidate superset for "owner ∈ these people". Owner is the Issue
 * Owner field ONLY — never the assignee — so we match on: the issue-owner
 * user object living in custom_fields and referencing the person's accountId
 * (always present, even when their email is hidden) or email. This is
 * intentionally loose (an accountId/email can appear in custom_fields for
 * reasons other than being *this* project's Issue Owner field) — loadBugRows
 * then post-filters on the exact resolved ownerEmail, which removes those
 * false positives.
 */
export async function ownedByConditions(emails: string[]): Promise<SQL> {
  const lower = emails.map((e) => e.toLowerCase());
  const accountIds = await accountIdsForEmails(lower);

  const clauses: SQL[] = [];
  for (const token of [...accountIds, ...lower]) {
    clauses.push(sql`${jiraIssues.customFields}::text ILIKE ${`%${token}%`}`);
  }
  return or(...clauses)!;
}

/**
 * Customer-found = the Freshdesk-ticket field holds a non-empty value. Mirrors
 * the SQL `is_customer` check in /api/bugs (`custom_fields ? field AND
 * value <> ''`): JSON null and "" both read as QA-found.
 */
function isCustomerFound(customFields: unknown): boolean {
  if (!customFields || typeof customFields !== "object") return false;
  const v = (customFields as Record<string, unknown>)[FRESHDESK_CUSTOM_FIELD];
  if (v === null || v === undefined) return false;
  return (typeof v === "string" ? v : JSON.stringify(v)) !== "";
}

/**
 * Load bug rows across one or more projects, resolving owner to the Issue
 * Owner field ONLY (never the assignee) and environment per project. Shared by every
 * bug-tracker scope
 * (single project, My Bugs, team board) so they all produce identical BugRows.
 * The caller supplies the scope + date conditions; the bug-type filter is added
 * here.
 */
export async function loadBugRows(
  conditions: SQL[],
  restrictToOwners?: string[]
): Promise<BugRow[]> {
  const accountIdEmailMap = await loadAccountIdEmailMap();
  const dir = await loadKekaDirectory();

  const rows = await db
    .select({
      id: jiraIssues.id,
      jiraKey: jiraIssues.jiraKey,
      summary: jiraIssues.summary,
      status: jiraIssues.status,
      statusCategory: jiraIssues.statusCategory,
      priority: jiraIssues.priority,
      customFields: jiraIssues.customFields,
      assigneeEmail: jiraIssues.assigneeEmail,
      assigneeName: jiraIssues.assigneeName,
      jiraCreatedAt: jiraIssues.jiraCreatedAt,
      jiraUpdatedAt: jiraIssues.jiraUpdatedAt,
      completedAt: jiraIssues.completedAt,
      issueOwnerFieldIds: jiraProjects.issueOwnerFieldIds,
      environmentFieldIds: jiraProjects.environmentFieldIds,
      rcaFieldIds: jiraProjects.rcaFieldIds,
      jiraBaseUrl: jiraProjects.jiraBaseUrl,
      projectKey: jiraProjects.jiraProjectKey,
      projectName: jiraProjects.name,
      canonicalStatus: projectStatusMappings.canonicalStatus,
    })
    .from(jiraIssues)
    .innerJoin(jiraProjects, eq(jiraIssues.projectId, jiraProjects.id))
    .leftJoin(
      projectStatusMappings,
      and(
        eq(projectStatusMappings.projectId, jiraIssues.projectId),
        eq(projectStatusMappings.rawStatus, jiraIssues.status)
      )
    )
    .where(and(bugTypeCondition, ...conditions));

  const mapped = rows.map((r): BugRow => {
    // Attribution is the Issue Owner field ONLY — the assignee is never the
    // bug owner, no matter how tempting a fallback it'd be when the field is
    // empty. A bug with no Issue Owner set is "Missing Issue Owner", full
    // stop; it does not become the assignee's bug.
    const rawOwnerEmail = extractIssueOwnerEmail(
      r.customFields,
      r.issueOwnerFieldIds,
      accountIdEmailMap
    );
    // Keka-only rule (src/lib/keka/people.ts): an owner who isn't a current
    // employee is treated as no owner at all, so the bug keeps showing up but
    // under "Missing Issue Owner" instead of under a name that no longer
    // belongs to anyone here. Dropping the row instead would hide a real open
    // bug; this puts it exactly where the board already asks you to look.
    // Mirrors the SQL gate in /api/bugs so both paths agree.
    const isKekaOwner = dir.isActive(rawOwnerEmail);
    const ownerEmail = isKekaOwner ? rawOwnerEmail : null;
    const ownerName = isKekaOwner
      ? extractIssueOwnerName(r.customFields, r.issueOwnerFieldIds) ?? MISSING_ISSUE_OWNER
      : MISSING_ISSUE_OWNER;
    const environment = resolveEnvironment(
      r.customFields as Record<string, unknown> | null,
      r.environmentFieldIds
    );
    const rca = rcaSummary(r.customFields as Record<string, unknown> | null, r.rcaFieldIds);

    return {
      id: r.id,
      jiraKey: r.jiraKey,
      summary: r.summary,
      projectKey: r.projectKey,
      projectName: r.projectName,
      jiraBaseUrl: r.jiraBaseUrl,
      status: r.status,
      statusCategory: r.statusCategory,
      priority: r.priority,
      priorityBucket: priorityBucket(r.priority),
      environment,
      rcaGiven: rca.given,
      rcaText: rca.text,
      isCustomerFound: isCustomerFound(r.customFields),
      ownerName,
      ownerEmail,
      assigneeName: r.assigneeName?.trim() || null,
      assigneeEmail: normalizeEmail(r.assigneeEmail),
      isOpen: !isDoneOrCancelled(r.canonicalStatus, r.statusCategory),
      isInvalid: BUG_INVALID_STATUSES.has(normalizeStatus(r.status)),
      jiraCreatedAt: r.jiraCreatedAt ? r.jiraCreatedAt.toISOString() : null,
      jiraUpdatedAt: r.jiraUpdatedAt ? r.jiraUpdatedAt.toISOString() : null,
      jiraClosedAt: bugEndDate(!isDoneOrCancelled(r.canonicalStatus, r.statusCategory), r.completedAt),
    };
  });

  // Keep only bugs whose resolved owner is in scope. This is what makes "My
  // Bugs" / a team's bugs mean *owned by*, not merely *assigned to* — a bug
  // assigned to me but owned by someone else is dropped here.
  if (restrictToOwners && restrictToOwners.length) {
    const owners = new Set(restrictToOwners.map((e) => e.toLowerCase()));
    return mapped.filter((b) => b.ownerEmail != null && owners.has(b.ownerEmail));
  }
  return mapped;
}

/**
 * Every bug of one project created within [start, end] (YYYY-MM-DD, inclusive).
 * Shared by the session-authed /api/projects/[id]/bugs route and the
 * token-authed /api/v1 route — both get the same cached rows.
 */
export async function fetchProjectBugs(
  projectId: string,
  start: string,
  end: string
): Promise<BugRow[]> {
  "use cache";
  cacheLife("minutes");
  cacheTag("projects", `project:${projectId}`);
  // Owner attribution is gated on keka_employees (loadBugRows), so a
  // joiner/leaver sync must refresh this.
  cacheTag(KEKA_DIRECTORY_TAG);

  return loadBugRows([
    eq(jiraIssues.projectId, projectId),
    ...dateRangeConditions(start, end),
  ]);
}
