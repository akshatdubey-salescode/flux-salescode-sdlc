import { eq, and } from "drizzle-orm";
import { db } from "@/lib/db";
import { slaRules } from "@/lib/db/schema";
import { validateConditionTree } from "@/lib/sla/conditions";
import { checkConditionValues } from "@/lib/sla/field-values";
import { requireRole } from "@/lib/auth/server";

export async function PATCH(
  req: Request,
  ctx: RouteContext<"/api/projects/[id]/sla-rules/[ruleId]">
) {
  await requireRole("ADMIN");
  const { id, ruleId } = await ctx.params;

  const [existing] = await db
    .select({ id: slaRules.id })
    .from(slaRules)
    .where(and(eq(slaRules.id, ruleId), eq(slaRules.projectId, id)))
    .limit(1);

  if (!existing) return Response.json({ error: "Rule not found" }, { status: 404 });

  let body: Partial<{
    name: string;
    description: string | null;
    conditions: unknown;
    thresholdHours: number;
    escalationMultiplier: number;
    notifyAssignee: boolean;
    notifyReporter: boolean;
    additionalEmails: string[];
    isActive: boolean;
  }>;

  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const patch: Record<string, unknown> = { updatedAt: new Date() };

  if (body.name !== undefined) patch.name = body.name.trim();
  if (body.description !== undefined) patch.description = body.description?.trim() ?? null;
  if (body.conditions !== undefined) {
    if (!validateConditionTree(body.conditions)) {
      return Response.json(
        { error: "conditions must be a valid OR-of-AND-groups structure" },
        { status: 400 }
      );
    }
    const valueError = await checkConditionValues(id, body.conditions);
    if (valueError) return Response.json({ error: valueError }, { status: 400 });
    patch.conditions = body.conditions;
  }
  if (body.thresholdHours !== undefined) patch.thresholdHours = String(body.thresholdHours);
  if (body.escalationMultiplier !== undefined) {
    if (typeof body.escalationMultiplier !== "number" || body.escalationMultiplier <= 1) {
      return Response.json(
        { error: "escalationMultiplier must be greater than 1" },
        { status: 400 }
      );
    }
    patch.escalationMultiplier = String(body.escalationMultiplier);
  }
  if (body.notifyAssignee !== undefined) patch.notifyAssignee = body.notifyAssignee;
  if (body.notifyReporter !== undefined) patch.notifyReporter = body.notifyReporter;
  if (body.additionalEmails !== undefined) patch.additionalEmails = body.additionalEmails;
  if (body.isActive !== undefined) patch.isActive = body.isActive;

  const [updated] = await db
    .update(slaRules)
    .set(patch)
    .where(and(eq(slaRules.id, ruleId), eq(slaRules.projectId, id)))
    .returning();

  return Response.json(updated);
}

export async function DELETE(
  _req: Request,
  ctx: RouteContext<"/api/projects/[id]/sla-rules/[ruleId]">
) {
  await requireRole("ADMIN");
  const { id, ruleId } = await ctx.params;

  const [existing] = await db
    .select({ id: slaRules.id })
    .from(slaRules)
    .where(and(eq(slaRules.id, ruleId), eq(slaRules.projectId, id)))
    .limit(1);

  if (!existing) return Response.json({ error: "Rule not found" }, { status: 404 });

  await db
    .delete(slaRules)
    .where(and(eq(slaRules.id, ruleId), eq(slaRules.projectId, id)));

  return new Response(null, { status: 204 });
}
