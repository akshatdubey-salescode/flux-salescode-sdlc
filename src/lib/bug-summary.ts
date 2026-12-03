// Pure helpers + shared types for the project Bug Summary tab. Kept framework-
// free so they can be unit-tested and reused by the API route and the UI.

export type BugPriorityBucket = "P1" | "P2" | "P3" | "Other";

/** One bug row as returned by the bug-tracker endpoints. */
export type BugRow = {
  id: string;
  jiraKey: string;
  summary: string;
  /** Project this bug belongs to — shown in cross-project (My Bugs / Team) views. */
  projectKey: string;
  projectName: string;
  /** Jira base URL of the bug's project, for building per-row browse links. */
  jiraBaseUrl: string | null;
  status: string;
  statusCategory: string | null;
  priority: string | null;
  priorityBucket: BugPriorityBucket;
  /** Normalized environment label; "—" when unset. */
  environment: string;
  /** True iff the Jira "RCA" custom field has a non-empty entry. */
  rcaGiven: boolean;
  /** Plain-text RCA content; null when not given (or no RCA field discovered). */
  rcaText: string | null;
  /**
   * Customer-found (external): the Jira Freshdesk-ticket field
   * (FRESHDESK_CUSTOM_FIELD) is set. Otherwise QA-found (internal). Same rule
   * as the bug board's "Customer-found only" filter.
   */
  isCustomerFound: boolean;
  /** Resolved owner: the Issue Owner field ONLY (never the assignee), else "Missing Issue Owner". */
  ownerName: string;
  /** Owner email (attribution key); null when the Issue Owner field is unset. */
  ownerEmail: string | null;
  /** Primary Jira assignee display name; null when the bug is unassigned. */
  assigneeName: string | null;
  /** Primary assignee email (normalized); null when unassigned. */
  assigneeEmail: string | null;
  /** Not yet resolved (status category is not Done). */
  isOpen: boolean;
  /**
   * Status excludes this bug from "real" counts — "Not a bug" / "Can't
   * Reproduce" — matching the performance engine's BUG_INVALID_STATUSES.
   */
  isInvalid: boolean;
  /** Created: when the bug was created in Jira. */
  jiraCreatedAt: string | null;
  jiraUpdatedAt: string | null;
  /** Closed: when the bug was closed; null while open (see bugEndDate). */
  jiraClosedAt: string | null;
};

/** Bucket label for bugs with neither an Issue Owner nor an assignee. */
export const MISSING_ISSUE_OWNER = "Missing Issue Owner";
export const ENV_UNSET = "—";

/** Per-developer rollup for the "Developer-wise Bug Count" table. */
export type OwnerSummary = {
  ownerName: string;
  ownerEmail: string | null;
  /** Bugs where this person is the assignee (independent of ownership). */
  assigned: number;
  p1: number;
  p2: number;
  p3: number;
  other: number;
  total: number;
  open: number;
  /** Bugs with no RCA entry in Jira (any status — open, QA, or closed). */
  rcaUnavailable: number;
};

/**
 * Aggregate bugs into per-owner P1/P2/P3/Other/Total/Open counts, sorted by
 * total (then open, then name) descending. Shared by the tab UI and the Excel
 * export so both show identical numbers.
 */
export function buildOwnerSummaries(bugs: BugRow[]): OwnerSummary[] {
  // How many bugs each person is the *assignee* of, keyed the same way owners
  // are (email when known, else display name) so the tally lines up with that
  // person's owner row.
  const assignedByKey = new Map<string, number>();
  for (const b of bugs) {
    const aKey = b.assigneeEmail ?? b.assigneeName;
    if (aKey) assignedByKey.set(aKey, (assignedByKey.get(aKey) ?? 0) + 1);
  }

  const map = new Map<string, OwnerSummary>();
  for (const b of bugs) {
    // Group by email when known so the same person isn't split by name casing;
    // fall back to the display name for unassigned/unresolved owners.
    const key = b.ownerEmail ?? b.ownerName;
    let s = map.get(key);
    if (!s) {
      s = {
        ownerName: b.ownerName,
        ownerEmail: b.ownerEmail,
        assigned: assignedByKey.get(key) ?? 0,
        p1: 0,
        p2: 0,
        p3: 0,
        other: 0,
        total: 0,
        open: 0,
        rcaUnavailable: 0,
      };
      map.set(key, s);
    }
    if (b.priorityBucket === "P1") s.p1++;
    else if (b.priorityBucket === "P2") s.p2++;
    else if (b.priorityBucket === "P3") s.p3++;
    else s.other++;
    s.total++;
    if (b.isOpen) s.open++;
    if (!b.rcaGiven) s.rcaUnavailable++;
  }
  return [...map.values()].sort(
    (a, b) =>
      b.total - a.total ||
      b.open - a.open ||
      a.ownerName.localeCompare(b.ownerName)
  );
}

/** Per-project rollup — the By Project counterpart of OwnerSummary. */
export type ProjectSummary = {
  projectKey: string;
  projectName: string;
  p1: number;
  p2: number;
  p3: number;
  other: number;
  total: number;
  open: number;
  rcaUnavailable: number;
};

/** Aggregate bugs into per-project counts, sorted by total (then open, then name) descending. */
export function buildProjectSummaries(bugs: BugRow[]): ProjectSummary[] {
  const map = new Map<string, ProjectSummary>();
  for (const b of bugs) {
    let s = map.get(b.projectKey);
    if (!s) {
      s = {
        projectKey: b.projectKey,
        projectName: b.projectName,
        p1: 0, p2: 0, p3: 0, other: 0, total: 0, open: 0, rcaUnavailable: 0,
      };
      map.set(b.projectKey, s);
    }
    if (b.priorityBucket === "P1") s.p1++;
    else if (b.priorityBucket === "P2") s.p2++;
    else if (b.priorityBucket === "P3") s.p3++;
    else s.other++;
    s.total++;
    if (b.isOpen) s.open++;
    if (!b.rcaGiven) s.rcaUnavailable++;
  }
  return [...map.values()].sort(
    (a, b) =>
      b.total - a.total ||
      b.open - a.open ||
      a.projectName.localeCompare(b.projectName)
  );
}

/**
 * Collapse Jira's free-text environment field to a canonical label. People
 * type the same environment many ways ("prod" / "Production" / "PRD"), so we
 * match on substrings of the lower-cased value rather than exact equality.
 * Unrecognized values are returned trimmed-as-is; null/blank → "—".
 */
export function normalizeEnvironment(raw: unknown): string {
  // The system field is plain text, but tolerate a Jira option object too.
  let value: string | null = null;
  if (typeof raw === "string") value = raw;
  else if (raw && typeof raw === "object" && "value" in raw) {
    const v = (raw as { value: unknown }).value;
    if (typeof v === "string") value = v;
  }

  const trimmed = (value ?? "").trim();
  if (!trimmed) return ENV_UNSET;

  const lower = trimmed.toLowerCase();
  if (/\bprod|production|\bprd\b|\blive\b/.test(lower)) return "Prod";
  if (/\buat\b/.test(lower)) return "UAT";
  if (/\bdemo\b/.test(lower)) return "Demo";

  // Jira's Environment is free text, so it sometimes holds a whole pasted
  // description (or wiki markup) rather than a label. Anything multi-line or
  // longer than a real environment name isn't a label — treat it as unset so
  // it can't pollute the Env filter chips with a paragraph of text.
  if (trimmed.length > ENV_LABEL_MAX_LEN || /[\r\n]/.test(trimmed)) return ENV_UNSET;
  return trimmed;
}

/** Longest free-text value still treated as an environment label, not prose. */
const ENV_LABEL_MAX_LEN = 30;

/**
 * Resolve an issue's environment label from its synced custom_fields. Prefers
 * the discovered "Environment" dropdown (option object {value}); falls back to
 * Jira's free-text system `environment` field. Returns "—" when neither is set.
 */
export function resolveEnvironment(
  cf: Record<string, unknown> | null | undefined,
  environmentFieldIds: string[] | null
): string {
  if (cf) {
    for (const id of environmentFieldIds ?? []) {
      const norm = normalizeEnvironment(cf[id]);
      if (norm !== ENV_UNSET) return norm;
    }
    const sys = normalizeEnvironment(cf["environment"]);
    if (sys !== ENV_UNSET) return sys;
  }
  return ENV_UNSET;
}

/**
 * Map a Jira priority name to a P1/P2/P3/Other bucket for the developer-wise
 * count table. Handles both numeric Jira priorities (P1..P4) and named ones
 * (Highest/High/Medium/Low), normalized to lower-case. P0/Blocker/Critical
 * fold into the most-severe bucket (P1).
 */
export function priorityBucket(priority: string | null): BugPriorityBucket {
  const p = (priority ?? "").trim().toLowerCase();
  if (["p0", "p1", "highest", "blocker", "critical"].includes(p)) return "P1";
  if (["p2", "high", "major"].includes(p)) return "P2";
  if (["p3", "medium", "moderate"].includes(p)) return "P3";
  return "Other";
}

/**
 * Bug Board severity bucket — P1/P2/P3/P4, matching the board's four fixed
 * severity columns (ALL_PRIORITY_COLS in bug-board-client.tsx) and
 * PRIORITY_WEIGHTS' value groupings (scorecard/config.ts). Distinct from
 * priorityBucket() above, whose 3-bucket-plus-"Other" shape belongs to the
 * separate per-project Bug Summary tab/export. Anything unmatched (including
 * a missing priority) folds into P4, the same way PRIORITY_WEIGHTS treats an
 * unmatched priority the same as P4/Low — so a project's P1+P2+P3+P4 always
 * reconciles with its total.
 */
export function bugBoardPriorityBucket(priority: string | null): "P1" | "P2" | "P3" | "P4" {
  const p = (priority ?? "").trim().toLowerCase();
  if (["p0", "p1", "highest", "blocker", "critical"].includes(p)) return "P1";
  if (["p2", "high", "major"].includes(p)) return "P2";
  if (["p3", "medium", "moderate"].includes(p)) return "P3";
  return "P4";
}

/**
 * Raw-SQL equivalent of priorityBucket(), for routes that need to bucket a
 * priority column inside a SQL query rather than after fetching rows into JS
 * (e.g. Bug Board's per-cell P1..P4 COUNT(*) FILTER aggregates). `column` is
 * the (already-qualified, if needed) SQL column reference, e.g. "ji.priority"
 * or "priority" — interpolate the result with sql.raw(...). `column` must
 * never be built from request/user input; every call site passes a fixed
 * source-code string.
 *
 * Same value groupings as priorityBucket() and PRIORITY_WEIGHTS
 * (scorecard/config.ts), but folds the "Other" bucket into P4 instead of a
 * 4th "unclassified" label — the Bug Board has exactly four severity
 * columns (P1-P4) and needs every bug to land in one of them so a project's
 * P1+P2+P3+P4 always reconciles with its total, matching how
 * PRIORITY_WEIGHTS already treats an unmatched priority the same as P4/Low
 * (both default to weight 1).
 */
export function priorityBucketSql(column: string): string {
  return `
    CASE
      WHEN lower(trim(${column})) IN ('p0', 'p1', 'highest', 'blocker', 'critical') THEN 'P1'
      WHEN lower(trim(${column})) IN ('p2', 'high', 'major') THEN 'P2'
      WHEN lower(trim(${column})) IN ('p3', 'medium', 'moderate') THEN 'P3'
      ELSE 'P4'
    END
  `;
}

/**
 * Is this issue done or cancelled — the "not open" side of Open/Closed?
 * Single source of truth for every "is this bug open" check in the app
 * (Bug Board, My Bugs, team board, project bug tracker, Excel export).
 *
 * Prefers the project's own curated canonical status — the same
 * project_status_mappings row a project's Status Mapping editor writes, and
 * the only source of truth the sync's changelog rollup trusts
 * (getStatusRawSets in sync.ts) — over the raw Jira status_category name.
 * That name is NOT the fixed 3-value enum ("To Do"/"In Progress"/"Done") it
 * looks like: different Jira sites/instances label the same green "done"
 * bucket differently — this org's own synced data has both "Done" and
 * "Complete" as distinct category names for what Jira colors green on the
 * exact same semantic bucket. A bare equality check against "Done" alone
 * silently missed every "Complete"-labelled bug, showing genuinely closed
 * bugs as still open. Falls back to that (Done-or-Complete, case-insensitive)
 * heuristic only for the handful of projects with no mapping row yet (see
 * /superuser/unmapped-projects) — never leaves them all stuck "open".
 */
export function isDoneOrCancelled(
  canonicalStatus: string | null,
  statusCategory: string | null
): boolean {
  if (canonicalStatus) return canonicalStatus === "DONE" || canonicalStatus === "CANCELLED";
  const cat = (statusCategory ?? "").trim().toLowerCase();
  return cat === "done" || cat === "complete";
}

/**
 * Closed date shown on bug-detail rows: when the bug was closed (its most recent
 * move into a done state, `jira_issues.completed_at`). Blank while the bug is
 * open — including a bug that was closed and then reopened — and blank for the
 * rare closed bug that has no recorded completion time.
 */
export function bugEndDate(isOpen: boolean, completedAt: Date | string | null | undefined): string | null {
  if (isOpen || !completedAt) return null;
  const d = completedAt instanceof Date ? completedAt : new Date(completedAt);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/** Compact "05/10/26" (dd/mm/yy) in the viewer's local time, for narrow table columns; empty string for a blank date. */
export function formatBugDate(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-GB", { day: "2-digit", month: "2-digit", year: "2-digit" });
}

// ---------------------------------------------------------------------------
// Filtering + sorting — shared by the Bug Summary UI and the external
// /api/v1 bug endpoint, so both always agree on what a filter means.
// Two stages, mirroring the UI: scope filters feed the developer-wise counts
// AND the detail list; detail filters + sort only narrow the detail list.
// ---------------------------------------------------------------------------

export type BugSortKey =
  | "key"
  | "project"
  | "summary"
  | "owner"
  | "assignee"
  | "priority"
  | "environment"
  | "status"
  | "start"
  | "end"
  | "updated";

export const BUG_SORT_KEYS: BugSortKey[] = [
  "key",
  "project",
  "summary",
  "owner",
  "assignee",
  "priority",
  "environment",
  "status",
  "start",
  "end",
  "updated",
];
export const DEFAULT_BUG_SORT: BugSortKey = "priority";
export const DEFAULT_BUG_SORT_DIR: "asc" | "desc" = "asc";

export function asBugSortKey(v: string | null | undefined): BugSortKey {
  return v && (BUG_SORT_KEYS as string[]).includes(v) ? (v as BugSortKey) : DEFAULT_BUG_SORT;
}

// Severity ordering so priority sorts P1 → P2 → P3 → Other.
export const BUCKET_RANK: Record<BugPriorityBucket, number> = {
  P1: 0,
  P2: 1,
  P3: 2,
  Other: 3,
};

export type BugScopeFilters = {
  /** Project keys to keep; null/empty = all projects. */
  projects?: ReadonlySet<string> | null;
  /** Exact normalized environment label; null = any. */
  env?: string | null;
  /** Drop "Not a bug" / "Can't Reproduce" bugs. */
  excludeInvalid?: boolean;
};

export function applyBugScopeFilters(bugs: BugRow[], f: BugScopeFilters): BugRow[] {
  const projects = f.projects && f.projects.size > 0 ? f.projects : null;
  return bugs.filter(
    (b) =>
      (!projects || projects.has(b.projectKey)) &&
      (!f.env || b.environment === f.env) &&
      (!f.excludeInvalid || !b.isInvalid)
  );
}

export type BugDetailFilters = {
  /** Owner key (email, else display name): matches the bug's owner OR assignee. */
  owner?: string | null;
  /** Case-insensitive substring search across the visible text columns. */
  q?: string | null;
};

export function applyBugDetailFilters(bugs: BugRow[], f: BugDetailFilters): BugRow[] {
  const needle = (f.q ?? "").trim().toLowerCase();
  const owner = f.owner || null;
  if (!owner && !needle) return bugs;
  return bugs.filter((b) => {
    // A developer's bugs are every bug they touch — as owner OR assignee.
    if (owner) {
      const ownerKey = b.ownerEmail ?? b.ownerName;
      const assigneeKey = b.assigneeEmail ?? b.assigneeName;
      if (ownerKey !== owner && assigneeKey !== owner) return false;
    }
    if (!needle) return true;
    return (
      b.jiraKey.toLowerCase().includes(needle) ||
      b.summary.toLowerCase().includes(needle) ||
      b.ownerName.toLowerCase().includes(needle) ||
      (b.assigneeName ?? "").toLowerCase().includes(needle) ||
      b.environment.toLowerCase().includes(needle) ||
      (b.priority ?? "").toLowerCase().includes(needle) ||
      b.status.toLowerCase().includes(needle) ||
      b.projectKey.toLowerCase().includes(needle) ||
      b.projectName.toLowerCase().includes(needle)
    );
  });
}

/** Returns a new sorted array; ties break on Jira key (numeric-aware). */
export function sortBugs(bugs: BugRow[], key: BugSortKey, dir: "asc" | "desc"): BugRow[] {
  const sign = dir === "asc" ? 1 : -1;
  return [...bugs].sort((a, b) => {
    let cmp = 0;
    switch (key) {
      case "key":
        cmp = a.jiraKey.localeCompare(b.jiraKey, undefined, { numeric: true });
        break;
      case "project":
        cmp = a.projectKey.localeCompare(b.projectKey);
        break;
      case "summary":
        cmp = a.summary.localeCompare(b.summary);
        break;
      case "owner":
        cmp = a.ownerName.localeCompare(b.ownerName);
        break;
      case "assignee":
        cmp = (a.assigneeName ?? "").localeCompare(b.assigneeName ?? "");
        break;
      case "priority":
        cmp = BUCKET_RANK[a.priorityBucket] - BUCKET_RANK[b.priorityBucket];
        break;
      case "environment":
        cmp = a.environment.localeCompare(b.environment);
        break;
      case "status":
        cmp = a.status.localeCompare(b.status);
        break;
      case "start":
        cmp =
          new Date(a.jiraCreatedAt ?? 0).getTime() - new Date(b.jiraCreatedAt ?? 0).getTime();
        break;
      case "end":
        // Open bugs have no end date — keep them at the bottom whichever way
        // the column is sorted, so the closed ones read as one block.
        if (!a.jiraClosedAt || !b.jiraClosedAt) {
          if (a.jiraClosedAt) return -1;
          if (b.jiraClosedAt) return 1;
          cmp = 0;
        } else {
          cmp = new Date(a.jiraClosedAt).getTime() - new Date(b.jiraClosedAt).getTime();
        }
        break;
      case "updated":
        cmp =
          new Date(a.jiraUpdatedAt ?? 0).getTime() - new Date(b.jiraUpdatedAt ?? 0).getTime();
        break;
    }
    if (cmp === 0) cmp = a.jiraKey.localeCompare(b.jiraKey, undefined, { numeric: true });
    return cmp * sign;
  });
}
