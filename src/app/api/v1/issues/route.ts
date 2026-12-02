import { NextResponse, connection } from "next/server";
import { authenticateApiToken } from "@/lib/auth/api-token";
import { loadTokenProjects } from "@/lib/external-api/projects";
import { resolveProjectRefs } from "@/lib/external-api/bugs-params";
import { parseIssuesQuery } from "@/lib/external-api/issues-params";
import { fetchProjectIssues } from "@/lib/project-issues-query";

// External, token-authed Jira issue list for one project, by Jira key:
// GET /api/v1/issues?project=PROM. Same rows and filters as the Project
// Tracking issue list (/api/projects/[id]/issues), which takes the DB id.
// Docs: src/lib/external-api/docs/issues.ts.

function jsonError(status: number, error: string, message: string) {
  return NextResponse.json({ error, message }, { status });
}

export async function GET(request: Request) {
  await connection();
  try {
    const auth = await authenticateApiToken(request, "issues:read");
    if (!auth.ok) return auth.response;

    const parsed = parseIssuesQuery(new URL(request.url).searchParams);
    if (!parsed.ok) return jsonError(400, "bad_request", parsed.message);
    const { project: ref, filters } = parsed.query;

    // Resolve against the token's own projects so a restricted token can't
    // probe which others exist.
    const allowed = await loadTokenProjects(auth.token);
    const resolved = resolveProjectRefs(ref, allowed);
    if (!resolved.ok) return jsonError(400, "bad_request", resolved.message);
    const project = allowed.find((p) => p.id === resolved.ids[0])!;

    const result = await fetchProjectIssues(project.id, filters);

    return NextResponse.json({
      project,
      filters,
      ...result,
    });
  } catch (error) {
    // Never log the request/headers here — they carry the bearer token.
    console.error("v1 issues error:", error instanceof Error ? error.message : error);
    return jsonError(500, "internal_error", "Something went wrong. Try again later.");
  }
}
