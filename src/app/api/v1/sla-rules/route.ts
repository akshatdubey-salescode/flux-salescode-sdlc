import { NextResponse, connection } from "next/server";
import { asc, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { slaRules } from "@/lib/db/schema";
import { authenticateApiToken } from "@/lib/auth/api-token";
import { loadTokenProjects, selectTokenProjects } from "@/lib/external-api/projects";
import { resolveProjectRefs } from "@/lib/external-api/bugs-params";
import { conditionTreeToHuman } from "@/components/sla-engine/helpers";
import { validateConditionTree } from "@/lib/sla/conditions";

// GET  /api/v1/sla-rules?projects=SC,DEV  — list rules (`bugs:read`).
//      Docs: src/lib/external-api/docs/sla-violations.ts.
// POST /api/v1/sla-rules                  — create a rule (`sla-rules:write`).
//      Docs: src/lib/external-api/docs/sla-rules-write.ts.

const MAX_NAME_LEN = 200;
const MAX_DESCRIPTION_LEN = 2000;
const MAX_ADDITIONAL_EMAILS = 50;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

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

type Parsed<T> = { ok: true; value: T } | { ok: false; message: string };

type CreateRuleInput = {
  project: string;
  name: string;
  description: string | null;
  conditions: RuleRow["conditions"];
  thresholdHours: number;
  escalationMultiplier: number;
  notifyAssignee: boolean;
  notifyReporter: boolean;
  additionalEmails: string[];
};

function parseCreateBody(body: unknown): Parsed<CreateRuleInput> {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, message: "Body must be a JSON object." };
  }
  const b = body as Record<string, unknown>;

  if (typeof b.project !== "string" || !b.project.trim()) {
    return { ok: false, message: "'project' is required: a Jira project key (e.g. PROM) or project id." };
  }
  if (typeof b.name !== "string" || !b.name.trim()) return { ok: false, message: "'name' is required." };
  const name = b.name.trim();
  if (name.length > MAX_NAME_LEN) return { ok: false, message: `'name' must be at most ${MAX_NAME_LEN} characters.` };

  if (b.description !== undefined && b.description !== null && typeof b.description !== "string") {
    return { ok: false, message: "'description' must be a string or null." };
  }
  const description = typeof b.description === "string" && b.description.trim() ? b.description.trim() : null;
  if (description && description.length > MAX_DESCRIPTION_LEN) {
    return { ok: false, message: `'description' must be at most ${MAX_DESCRIPTION_LEN} characters.` };
  }

  if (!validateConditionTree(b.conditions)) {
    return {
      ok: false,
      message:
        "'conditions' must be { operator: \"OR\", groups: [{ operator: \"AND\", conditions: [{ field, operator, value }] }] } with valid fields, operators and non-empty values. See the docs.",
    };
  }

  if (typeof b.thresholdHours !== "number" || !Number.isFinite(b.thresholdHours) || b.thresholdHours <= 0) {
    return { ok: false, message: "'thresholdHours' must be a number greater than 0." };
  }
  // numeric(10, 2) column: cap well under its 99,999,999.99 limit.
  if (b.thresholdHours > 1_000_000) return { ok: false, message: "'thresholdHours' must be at most 1000000." };

  let escalationMultiplier = 2;
  if (b.escalationMultiplier !== undefined) {
    if (
      typeof b.escalationMultiplier !== "number" ||
      !Number.isFinite(b.escalationMultiplier) ||
      b.escalationMultiplier <= 1 ||
      b.escalationMultiplier > 100
    ) {
      return { ok: false, message: "'escalationMultiplier' must be a number greater than 1 and at most 100." };
    }
    escalationMultiplier = b.escalationMultiplier;
  }

  for (const key of ["notifyAssignee", "notifyReporter"] as const) {
    if (b[key] !== undefined && typeof b[key] !== "boolean") {
      return { ok: false, message: `'${key}' must be true or false.` };
    }
  }

  let additionalEmails: string[] = [];
  if (b.additionalEmails !== undefined) {
    if (!Array.isArray(b.additionalEmails) || !b.additionalEmails.every((e) => typeof e === "string")) {
      return { ok: false, message: "'additionalEmails' must be an array of email addresses." };
    }
    additionalEmails = [...new Set((b.additionalEmails as string[]).map((e) => e.trim()).filter(Boolean))];
    const bad = additionalEmails.find((e) => !EMAIL_RE.test(e));
    if (bad) return { ok: false, message: `'additionalEmails' has an invalid address: ${bad}` };
    if (additionalEmails.length > MAX_ADDITIONAL_EMAILS) {
      return { ok: false, message: `'additionalEmails' may list at most ${MAX_ADDITIONAL_EMAILS} addresses.` };
    }
  }

  return {
    ok: true,
    value: {
      project: b.project.trim(),
      name,
      description,
      conditions: b.conditions,
      thresholdHours: b.thresholdHours,
      escalationMultiplier,
      notifyAssignee: (b.notifyAssignee as boolean | undefined) ?? true,
      notifyReporter: (b.notifyReporter as boolean | undefined) ?? false,
      additionalEmails,
    },
  };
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
    const parsed = parseCreateBody(body);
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
