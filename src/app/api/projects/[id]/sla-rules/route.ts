import { eq, and } from "drizzle-orm";
import { db } from "@/lib/db";
import { slaRules, jiraProjects } from "@/lib/db/schema";
import { requireRole } from "@/lib/auth/server";
import { validateConditionTree } from "@/lib/sla/conditions";
import { checkConditionValues } from "@/lib/sla/field-values";

export async function GET(
  _req: Request,
  ctx: RouteContext<"/api/projects/[id]/sla-rules">
) {
  await requireRole("ADMIN");
  const { id } = await ctx.params;

  const [project] = await db
    .select({ id: jiraProjects.id })
    .from(jiraProjects)
    .where(and(eq(jiraProjects.id, id), eq(jiraProjects.isActive, true)))
    .limit(1);

  if (!project) return Response.json({ error: "Project not found" }, { status: 404 });

  const rules = await db
    .select()
    .from(slaRules)
    .where(eq(slaRules.projectId, id))
    .orderBy(slaRules.createdAt);

  return Response.json(rules);
}

export async function POST(
  req: Request,
  ctx: RouteContext<"/api/projects/[id]/sla-rules">
) {
  const user = await requireRole("ADMIN");
  const { id } = await ctx.params;

  const [project] = await db
    .select({ id: jiraProjects.id })
    .from(jiraProjects)
    .where(and(eq(jiraProjects.id, id), eq(jiraProjects.isActive, true)))
    .limit(1);

  if (!project) return Response.json({ error: "Project not found" }, { status: 404 });

  let body: {
    name: string;
    description?: string | null;
    conditions: unknown;
    thresholdHours: number;
    escalationMultiplier?: number;
    notifyAssignee?: boolean;
    notifyReporter?: boolean;
    additionalEmails?: string[];
  };

  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const { name, description, conditions, thresholdHours, escalationMultiplier } = body;

  if (!name?.trim()) {
    return Response.json({ error: "name is required" }, { status: 400 });
  }

  if (!validateConditionTree(conditions)) {
    return Response.json(
      { error: "conditions must be a valid OR-of-AND-groups structure" },
      { status: 400 }
    );
  }
  const valueError = await checkConditionValues(id, conditions);
  if (valueError) return Response.json({ error: valueError }, { status: 400 });

  if (typeof thresholdHours !== "number" || thresholdHours <= 0) {
    return Response.json({ error: "thresholdHours must be a positive number" }, { status: 400 });
  }

  if (
    escalationMultiplier !== undefined &&
    (typeof escalationMultiplier !== "number" || escalationMultiplier <= 1)
  ) {
    return Response.json(
      { error: "escalationMultiplier must be greater than 1" },
      { status: 400 }
    );
  }

  const [rule] = await db
    .insert(slaRules)
    .values({
      projectId: id,
      name: name.trim(),
      description: description?.trim() ?? null,
      conditions,
      thresholdHours: String(thresholdHours),
      escalationMultiplier: String(escalationMultiplier ?? 2),
      notifyAssignee: body.notifyAssignee ?? true,
      notifyReporter: body.notifyReporter ?? false,
      additionalEmails: body.additionalEmails ?? [],
      isActive: true,
      createdBy: user.id,
    })
    .returning();

  return Response.json(rule, { status: 201 });
}
