import { NextResponse, connection } from "next/server";
import { authenticateApiToken } from "@/lib/auth/api-token";
import { loadTokenProjects } from "@/lib/external-api/projects";
import { resolveProjectRefs } from "@/lib/external-api/bugs-params";
import { FEATURE_FLAGS, isEnabled } from "@/lib/feature-flags";
import { getSettings, listSupportTickets } from "@/lib/support/store";

// External, token-authed support ticket list for one project, by Jira key:
// GET /api/v1/support/tickets?project=PROM. Same rows as the Support tab's
// ticket list (/api/projects/[id]/support/tickets), which takes the DB id.
// Docs: src/lib/external-api/docs/support-tickets.ts.

function jsonError(status: number, error: string, message: string) {
  return NextResponse.json({ error, message }, { status });
}

export async function GET(request: Request) {
  await connection();
  try {
    const auth = await authenticateApiToken(request, "support:read");
    if (!auth.ok) return auth.response;

    if (!(await isEnabled(FEATURE_FLAGS.SUPPORT_REPORTS))) {
      return jsonError(404, "not_found", "Support tickets are not enabled on this deployment.");
    }

    const ref = new URL(request.url).searchParams.get("project")?.trim() ?? "";
    if (!ref) return jsonError(400, "bad_request", "'project' is required: a Jira project key (e.g. PROM) or project id.");
    if (ref.includes(",")) return jsonError(400, "bad_request", "'project' takes one project. Call once per project.");

    // Resolve against the token's own projects so a restricted token can't
    // probe which others exist.
    const allowed = await loadTokenProjects(auth.token);
    const resolved = resolveProjectRefs(ref, allowed);
    if (!resolved.ok) return jsonError(400, "bad_request", resolved.message);
    const project = allowed.find((p) => p.id === resolved.ids[0])!;

    const [tickets, settings] = await Promise.all([listSupportTickets(project.id), getSettings(project.id)]);

    return NextResponse.json({
      project: { ...project, jiraBaseUrl: project.jiraBaseUrl.replace(/\/+$/, "") },
      settings: {
        enabled: settings.enabled,
        supportLabel: settings.supportLabel,
        officeHours: settings.officeHours,
      },
      total: tickets.length,
      tickets,
    });
  } catch (error) {
    // Never log the request/headers here — they carry the bearer token.
    console.error("v1 support tickets error:", error instanceof Error ? error.message : error);
    return jsonError(500, "internal_error", "Something went wrong. Try again later.");
  }
}
