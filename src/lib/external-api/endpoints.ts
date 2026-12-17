// Registry of APIs that external apps may call with an API token. Each entry
// is one grantable scope, covering one or more /api/v1 routes.
// Exposing a new API = add an entry here + write its /api/v1 route(s)
// (call authenticateApiToken(request, scope, projectId?)) + its markdown doc.
// The superuser API Tokens page lists these as grantable scopes.

import { BUGS_DOC } from "./docs/bugs";
import { SLA_VIOLATIONS_DOC } from "./docs/sla-violations";
import { SLA_RULES_WRITE_DOC } from "./docs/sla-rules-write";
import { ISSUES_DOC } from "./docs/issues";
import { SUPPORT_TICKETS_DOC } from "./docs/support-tickets";
import { PAGES_WRITE_DOC } from "./docs/pages-write";

export type ExposedRoute = {
  method: "GET" | "POST" | "PUT";
  /** Path template, shown in the UI. */
  path: string;
};

export type ExposedEndpoint = {
  /** Scope a token must hold to call these routes. */
  scope: string;
  title: string;
  routes: ExposedRoute[];
  /**
   * GET route (with query) used for the "Try it" curl after creating a token.
   * Omitted for write-only scopes; their docs carry a full example instead.
   */
  examplePath?: string;
  summary: string;
  /** True if the routes read project data that a token's project list restricts. */
  projectScoped: boolean;
  /** Markdown docs; {{BASE_URL}} is replaced with the deployment origin. */
  docs: string;
};

export const EXPOSED_ENDPOINTS: ExposedEndpoint[] = [
  {
    scope: "bugs:read",
    title: "Bug board & SLA breaches",
    routes: [
      { method: "GET", path: "/api/v1/projects" },
      { method: "GET", path: "/api/v1/bugs?projects={keys}" },
      { method: "GET", path: "/api/v1/projects/{projectId}/bugs" },
      { method: "GET", path: "/api/v1/sla-violations?projects={keys}" },
      { method: "GET", path: "/api/v1/sla-rules?projects={keys}" },
    ],
    examplePath: "/api/v1/bugs?status=open&limit=10",
    summary: "Bugs for one or many projects (by Jira key) with every Bug Summary filter: date range, environment, owner, search, status, priority, bug type (customer-found vs QA-found), sort and paging. Also SLA rule violations and the SLA rules behind them, per project (by Jira key). Includes a project list for key/name → id lookups.",
    projectScoped: true,
    docs: BUGS_DOC + SLA_VIOLATIONS_DOC,
  },
  {
    scope: "issues:read",
    title: "Jira issues by project key",
    routes: [{ method: "GET", path: "/api/v1/issues?project={key}" }],
    examplePath: "/api/v1/issues?project=PROM&pageSize=10",
    summary: "A project's Jira issues by Jira key (e.g. PROM), with the Project Tracking filters: search, status, priority, type, assignee, reporter, labels, created and delivery dates, sort and paging.",
    projectScoped: true,
    docs: ISSUES_DOC,
  },
  {
    scope: "support:read",
    title: "Support tickets",
    routes: [{ method: "GET", path: "/api/v1/support/tickets?project={key}" }],
    examplePath: "/api/v1/support/tickets?project=PROM",
    summary: "A project's client support tickets by Jira key (e.g. PROM), as on the Support tab: priority, category, raised / first-response / closed times, ETA, current owner and hand-offs, RCA and users affected.",
    projectScoped: true,
    docs: SUPPORT_TICKETS_DOC,
  },
  {
    scope: "sla-rules:write",
    title: "Create SLA rules",
    routes: [{ method: "POST", path: "/api/v1/sla-rules" }],
    summary: "Create an SLA rule on a project (by Jira key): conditions, threshold, escalation and who to notify. Rules are attributed to the superuser who created the token.",
    projectScoped: true,
    docs: SLA_RULES_WRITE_DOC,
  },
  {
    scope: "pages:write",
    title: "Publish pages",
    routes: [{ method: "PUT", path: "/api/v1/pages/{slug}" }],
    summary: "Create or replace a hosted HTML page (/p/{slug}) from a script, e.g. to republish a generated report. The body is the raw HTML file (≤ 2 MB). New pages belong to the superuser who created the token, and only that person's pages can be replaced.",
    projectScoped: false,
    docs: PAGES_WRITE_DOC,
  },
];

export const EXPOSED_SCOPES = new Set(EXPOSED_ENDPOINTS.map((e) => e.scope));
