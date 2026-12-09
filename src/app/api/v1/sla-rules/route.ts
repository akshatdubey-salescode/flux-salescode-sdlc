import { NextResponse, connection } from "next/server";
import { asc, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { slaRules } from "@/lib/db/schema";
import { authenticateApiToken } from "@/lib/auth/api-token";
import { loadTokenProjects, selectTokenProjects } from "@/lib/external-api/projects";
import { resolveProjectRefs } from "@/lib/external-api/bugs-params";
import { conditionTreeToHuman } from "@/components/sla-engine/helpers";
import { parseCreateSlaRuleBody } from "@/lib/external-api/sla-rules-params";
import { checkConditionValues } from "@/lib/sla/field-values";

// GET  /api/v1/sla-rules?projects=SC,DEV  — list rules (`bugs:read`).
//      Docs: src/lib/external-api/docs/sla-violations.ts.
// POST /api/v1/sla-rules                  — create a rule (`sla-rules:write`).
//      Docs: src/lib/external-api/docs/sla-rules-write.ts.

function jsonError(status: number, error: string, message: string) {
  return NextResponse.json({ error, message }, { status });
}

type RuleRow = typeof slaRules.$inferSelect;

function toExternalRule(r: RuleRow, project: { key: string; name: string }) {
  const thresholdHours = Number(r.thresholdHours);
  const escalationMultiplier = Number(r.escalationMultiplier);
  return {
    id: r.id,
    projectKey: project.key,
    projectName: project.name,
    name: r.name,
    description: r.description,
    isActive: r.isActive,
    conditionText: conditionTreeToHuman(r.conditions),
    conditions: r.conditions,
    thresholdHours,
    escalationMultiplier,
    escalationHours: thresholdHours * escalationMultiplier,
    notifyAssignee: r.notifyAssignee,
    notifyReporter: r.notifyReporter,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  };
}

export async function GET(request: Request) {
  await connection();
  try {
    const auth = await authenticateApiToken(request, "bugs:read");
    if (!auth.ok) return auth.response;

    const sel = await selectTokenProjects(auth.token, new URL(request.url).searchParams.get("projects"));
    if (!sel.ok) return jsonError(400, "bad_request", sel.message);
    const byId = new Map(sel.projects.map((p) => [p.id, p]));

    const rows = byId.size
      ? await db
          .select()
          .from(slaRules)
          .where(inArray(slaRules.projectId, [...byId.keys()]))
          .orderBy(asc(slaRules.name))
      : [];

    const rules = rows.map((r) => toExternalRule(r, byId.get(r.projectId)!));

    return NextResponse.json({
      projects: sel.projects.map(({ id, key, name }) => ({ id, key, name })),
      count: rules.length,
      rules,
    });
  } catch (error) {
    // Never log the request/headers here — they carry the bearer token.
    console.error("v1 sla-rules error:", error instanceof Error ? error.message : error);
    return jsonError(500, "internal_error", "Something went wrong. Try again later.");
  }
}

export async function POST(request: Request) {
  await connection();
  try {
    const auth = await authenticateApiToken(request, "sla-rules:write");
    if (!auth.ok) return auth.response;

    // SLA rules have a required owner; API-created ones belong to the
    // superuser who minted the token.
    const ownerId = auth.token.createdBy;
    if (!ownerId) {
      return jsonError(
        403,
        "forbidden",
        "This token's creator no longer exists, so rules can't be attributed to anyone. Ask a superuser for a new token."
      );
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return jsonError(400, "bad_request", "Body must be valid JSON (send 'Content-Type: application/json').");
    }
    const parsed = parseCreateSlaRuleBody(body);
    if (!parsed.ok) return jsonError(400, "bad_request", parsed.message);
    const input = parsed.value;

    if (input.project.includes(",")) {
      return jsonError(400, "bad_request", "'project' takes one project.");
    }
    // Resolve against the token's own projects so a restricted token can't
    // write to (or probe for) projects outside its allow-list.
    const allowed = await loadTokenProjects(auth.token);
    const resolved = resolveProjectRefs(input.project, allowed);
    if (!resolved.ok) return jsonError(400, "bad_request", resolved.message);
    const project = allowed.find((p) => p.id === resolved.ids[0])!;
    if (!project.isActive) {
      return jsonError(409, "conflict", `Project ${project.key} is inactive; SLA rules can only be added to active projects.`);
    }
    const valueError = await checkConditionValues(project.id, input.conditions);
    if (valueError) return jsonError(400, "bad_request", valueError);

    const [rule] = await db
      .insert(slaRules)
      .values({
        projectId: project.id,
        name: input.name,
        description: input.description,
        conditions: input.conditions,
        thresholdHours: String(input.thresholdHours),
        escalationMultiplier: String(input.escalationMultiplier),
        notifyAssignee: input.notifyAssignee,
        notifyReporter: input.notifyReporter,
        additionalEmails: input.additionalEmails,
        isActive: true,
        createdBy: ownerId,
      })
      .returning();

    return NextResponse.json(
      { rule: { ...toExternalRule(rule, project), additionalEmails: rule.additionalEmails } },
      { status: 201 }
    );
  } catch (error) {
    // Never log the request/headers here — they carry the bearer token.
    console.error("v1 sla-rules create error:", error instanceof Error ? error.message : error);
    return jsonError(500, "internal_error", "Something went wrong. Try again later.");
  }
}
