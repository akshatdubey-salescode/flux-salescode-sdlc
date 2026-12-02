// Query parsing for GET /api/v1/issues. Strict: an unknown value gets a 400
// naming the parameter, rather than being silently ignored or reaching the DB.
// Docs: ./docs/issues.ts — keep in sync.

import type { ProjectIssueFilters } from "@/lib/project-issues-query";

export const ISSUES_DEFAULT_PAGE_SIZE = 50;
export const ISSUES_MAX_PAGE_SIZE = 200;
export const ISSUES_SORT_BY = ["updated", "created", "priority", "status", "delivery"] as const;

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function isValidDate(s: string): boolean {
  if (!ISO_DATE.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

function list(v: string | null): string[] {
  return [...new Set((v ?? "").split(",").map((s) => s.trim()).filter(Boolean))];
}

export type IssuesQuery = { project: string; filters: ProjectIssueFilters };

export function parseIssuesQuery(
  sp: URLSearchParams
): { ok: true; query: IssuesQuery } | { ok: false; message: string } {
  const project = sp.get("project")?.trim() ?? "";
  if (!project) return { ok: false, message: "'project' is required: a Jira project key (e.g. PROM) or project id." };
  if (project.includes(",")) return { ok: false, message: "'project' takes one project. Call once per project." };

  const dates: Record<string, string> = {};
  for (const name of ["dateFrom", "dateTo", "deliveryDateFrom", "deliveryDateTo"]) {
    const v = sp.get(name)?.trim() ?? "";
    if (v && !isValidDate(v)) return { ok: false, message: `'${name}' must be a date as YYYY-MM-DD.` };
    dates[name] = v;
  }
  if (dates.dateFrom && dates.dateTo && dates.dateFrom > dates.dateTo) {
    return { ok: false, message: "'dateFrom' must not be after 'dateTo'." };
  }
  if (dates.deliveryDateFrom && dates.deliveryDateTo && dates.deliveryDateFrom > dates.deliveryDateTo) {
    return { ok: false, message: "'deliveryDateFrom' must not be after 'deliveryDateTo'." };
  }

  const sortBy = sp.get("sortBy") ?? "updated";
  if (!(ISSUES_SORT_BY as readonly string[]).includes(sortBy)) {
    return { ok: false, message: `'sortBy' must be one of ${ISSUES_SORT_BY.join(", ")}.` };
  }
  const sortDir = sp.get("sortDir") ?? "desc";
  if (sortDir !== "asc" && sortDir !== "desc") return { ok: false, message: "'sortDir' must be asc or desc." };

  const pageSizeRaw = sp.get("pageSize");
  const pageSize = pageSizeRaw === null ? ISSUES_DEFAULT_PAGE_SIZE : /^\d+$/.test(pageSizeRaw) ? Number(pageSizeRaw) : NaN;
  if (!(pageSize >= 1 && pageSize <= ISSUES_MAX_PAGE_SIZE)) {
    return { ok: false, message: `'pageSize' must be a whole number from 1 to ${ISSUES_MAX_PAGE_SIZE}.` };
  }
  const pageRaw = sp.get("page");
  const page = pageRaw === null ? 1 : /^\d+$/.test(pageRaw) ? Number(pageRaw) : NaN;
  if (!(page >= 1)) return { ok: false, message: "'page' must be a whole number, 1 or more." };

  return {
    ok: true,
    query: {
      project,
      filters: {
        q: sp.get("q")?.trim() ?? "",
        statusList: list(sp.get("status")),
        priorityList: list(sp.get("priority")),
        assigneeList: list(sp.get("assignee")),
        reporterList: list(sp.get("reporter")),
        issueTypeList: list(sp.get("issueType")),
        labelsList: list(sp.get("labels")),
        dateFrom: dates.dateFrom,
        dateTo: dates.dateTo,
        deliveryDateFrom: dates.deliveryDateFrom,
        deliveryDateTo: dates.deliveryDateTo,
        sortBy,
        sortDir,
        pageSize,
        page,
      },
    },
  };
}
