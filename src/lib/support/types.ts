// Shared types for support tickets and the daily client support report.
// schema.ts imports from here as types only, so there is no runtime cycle.

export const SUPPORT_CATEGORIES = [
  "bug",
  "understanding",
  "data_issue",
  "data_upload",
  "image_upload",
  "others",
] as const;
export type SupportCategory = (typeof SUPPORT_CATEGORIES)[number];

export const CATEGORY_LABELS: Record<SupportCategory, string> = {
  bug: "Bug",
  understanding: "Understanding",
  data_issue: "Data Issue",
  data_upload: "Data Upload",
  image_upload: "Image Upload",
  others: "Others",
};

export type OwnerSide = "salescode" | "client";

export const PRIORITIES = ["P1", "P2", "P3", "P4"] as const;
export type Priority = (typeof PRIORITIES)[number];

export type PeriodMode = "mtd" | "ytd" | "custom";

// How often the report is built (user decision, 2026-11-25): every day, or
// once a week on `weeklyDay` (0 = Sunday … 5 = Friday), at 17:00 project time.
export type ReportFrequency = "daily" | "weekly";

export type SlaTargets = Record<Priority, { responseMin: number; resolutionMin: number }>;

export const DEFAULT_SLA: SlaTargets = {
  P1: { responseMin: 10, resolutionMin: 240 },
  P2: { responseMin: 10, resolutionMin: 480 },
  P3: { responseMin: 30, resolutionMin: 1440 },
  P4: { responseMin: 30, resolutionMin: 2400 },
};

export type OwnershipEvent = { side: OwnerSide; at: Date };

// start/end are HH:MM wall time in `timeZone` (the project's IANA timezone,
// which also sets the report day and display times); days are Sunday-first
// (0 = Sunday).
export type OfficeHours = { start: string; end: string; days: number[]; timeZone: string };

export const DEFAULT_OFFICE_HOURS: OfficeHours = {
  start: "10:00",
  end: "19:00",
  days: [1, 2, 3, 4, 5],
  timeZone: "Asia/Kolkata",
};

export type ReportTicketInput = {
  issueId: string;
  jiraKey: string;
  summary: string;
  priority: Priority;
  category: SupportCategory | null;
  createdAt: Date; // effective raised time: Flux raised_at ?? Jira creation
  resolvedAt: Date | null; // null = open
  firstRespondedAt: Date | null;
  rcaGiven: boolean; // Flux rca_shared toggle
  usersReported: number | null;
  usersImpacted: number | null;
  eta: string | null; // YYYY-MM-DD, set in Flux only (no Jira fallback since 2026-12-03)
  events: OwnershipEvent[]; // live (non-deleted) only
};

export type Cell = { ftd: number; period: number; open: number };

export type SummaryRowKey =
  | "bugs"
  | "rca"
  | "understanding"
  | "data_issue"
  | "data_upload"
  | "image_upload"
  | "others"
  | "total";

export type SupportReportData = {
  projectName: string;
  reportDate: string;
  periodLabel: string;
  sharedBy: string;
  summary: Record<SummaryRowKey, Record<"all" | Priority, Cell>>;
  sla: Record<
    Priority,
    {
      agreed: { responseMin: number; resolutionMin: number };
      avgResponseMin: number | null;
      avgResolutionMin: number | null;
    }
  >;
  impact: {
    jiraKey: string;
    summary: string;
    priority: "P1" | "P2";
    usersReported: number | null;
    usersImpacted: number | null;
    // Flux RCA toggle (added 2026-11-20). Reports stored before then lack it;
    // the email renders "–" for undefined.
    rcaShared?: boolean;
  }[];
  openBugs: {
    jiraKey: string;
    summary: string;
    createdOn: string;
    ageDays: number;
    priority: Priority;
    eta: string | null;
  }[];
  uncategorised: { issueId: string; jiraKey: string; summary: string }[];
  // Year-to-date ticket snapshot for the Excel attachment (added 2026-11-20).
  // Reports stored before then lack it and are sent without an attachment.
  ytdTickets?: YtdTicketRow[];
  // The project's IANA timezone when built (added 2026-11-21); reports stored
  // before then were IST.
  timeZone?: string;
  // Settings → Client name (else the project name) and the rendered email
  // subject, fixed at build time (added 2026-11-25). Older reports lack them
  // and use the original subject and the project name.
  clientName?: string;
  subject?: string;
};

/**
 * One support ticket raised (in the project's timezone) from the start of the
 * project up to the report date, as stored on the report and written to the Excel attachment.
 * JSON-serialisable: instants are ISO strings, calendar days YYYY-MM-DD.
 */
export type YtdTicketRow = {
  jiraKey: string;
  summary: string;
  category: SupportCategory | null;
  priority: Priority;
  status: string; // Jira status name
  isOpen: boolean;
  raisedAt: string; // ISO, effective raised time
  firstRespondedAt: string | null;
  responseMin: number | null; // Salescode office-hour minutes, raised → first response
  resolvedAt: string | null;
  resolutionMin: number | null; // Salescode office-hour minutes, raised → resolved
  ownerSide: OwnerSide;
  rcaShared: boolean;
  usersReported: number | null;
  usersImpacted: number | null;
  eta: string | null; // YYYY-MM-DD, set in Flux only (no Jira fallback since 2026-12-03)
};
