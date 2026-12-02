import type { NextRequest } from "next/server";
import { eq, and } from "drizzle-orm";
import { db } from "@/lib/db";
import { jiraProjects } from "@/lib/db/schema";
import { requireAuth } from "@/lib/auth/server";
import { fetchProjectIssues, type ProjectIssueFilters } from "@/lib/project-issues-query";

export async function GET(
  req: NextRequest,
  ctx: RouteContext<"/api/projects/[id]/issues">
) {
  await requireAuth();
  const { id } = await ctx.params;

  const [project] = await db
    .select({ id: jiraProjects.id })
    .from(jiraProjects)
    .where(and(eq(jiraProjects.id, id), eq(jiraProjects.isActive, true)))
    .limit(1);

  if (!project) return Response.json({ error: "Project not found" }, { status: 404 });

  const { searchParams } = req.nextUrl;

  const filters: ProjectIssueFilters = {
    q: searchParams.get("q")?.trim() ?? "",
    statusList: (searchParams.get("status") ?? "").split(",").map((s) => s.trim()).filter(Boolean),
    priorityList: (searchParams.get("priority") ?? "").split(",").map((s) => s.trim()).filter(Boolean),
    assigneeList: (searchParams.get("assignee") ?? "").split(",").map((s) => s.trim()).filter(Boolean),
    reporterList: (searchParams.get("reporter") ?? "").split(",").map((s) => s.trim()).filter(Boolean),
    issueTypeList: (searchParams.get("issueType") ?? "").split(",").map((s) => s.trim()).filter(Boolean),
    labelsList: (searchParams.get("labels") ?? "").split(",").map((s) => s.trim()).filter(Boolean),
    dateFrom: searchParams.get("dateFrom") ?? "",
    dateTo: searchParams.get("dateTo") ?? "",
    deliveryDateFrom: searchParams.get("deliveryDateFrom") ?? "",
    deliveryDateTo: searchParams.get("deliveryDateTo") ?? "",
    sortBy: searchParams.get("sortBy") ?? "updated",
    sortDir: searchParams.get("sortDir") === "asc" ? "asc" : "desc",
    pageSize: Math.min(200, Math.max(1, parseInt(searchParams.get("pageSize") ?? "50", 10))),
    page: Math.max(1, parseInt(searchParams.get("page") ?? "1", 10)),
  };

  return Response.json(await fetchProjectIssues(id, filters));
}
