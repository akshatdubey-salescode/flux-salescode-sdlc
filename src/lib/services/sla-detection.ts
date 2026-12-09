import { and, eq, isNull } from "drizzle-orm";
import { db } from "@/lib/db";
import { slaEnvironment, type SlaEnvironment } from "@/lib/sla/environment";
import {
  jiraIssues,
  jiraProjects,
  slaRules,
  slaViolations,
  type JiraIssue,
  type SlaCondition,
  type SlaConditionTree,
  type SlaRule,
} from "@/lib/db/schema";

// ---------------------------------------------------------------------------
// Condition evaluation
// ---------------------------------------------------------------------------

/**
 * The "created_at" field compares against issue.jiraCreatedAt (a real
 * timestamp) rather than a string field, so it's evaluated separately from
 * the equals/not_equals/in fields below. cond.value is a "YYYY-MM-DD"
 * calendar date (validated on write in the sla-rules API routes).
 */
function evaluateCreatedAtCondition(createdAt: Date | null, cond: SlaCondition): boolean {
  if (createdAt === null) return false;

  const target = new Date(`${cond.value}T00:00:00.000Z`);
  if (isNaN(target.getTime())) return false;

  switch (cond.operator) {
    case "on_or_after":
      return createdAt.getTime() >= target.getTime();
    case "on_or_before": {
      // Inclusive of the whole target day, not just midnight at its start.
      const endOfDay = new Date(target.getTime() + 24 * 60 * 60 * 1000 - 1);
      return createdAt.getTime() <= endOfDay.getTime();
    }
    case "on_date":
      return createdAt.toISOString().slice(0, 10) === cond.value;
    default:
      return false;
  }
}

function evaluateCondition(issue: JiraIssue, env: SlaEnvironment, cond: SlaCondition): boolean {
  if (cond.field === "created_at") {
    return evaluateCreatedAtCondition(issue.jiraCreatedAt, cond);
  }

  const fieldValue = ((): string | null => {
    switch (cond.field) {
      case "status":         return issue.status;
      case "status_category": return issue.statusCategory ?? null;
      case "issue_type":     return issue.issueType;
      case "priority":       return issue.priority ?? null;
      case "environment":    return env; // "Not set" is a value of its own
      default:               return null; // "created_at" is handled above and never reaches here
    }
  })();

  if (fieldValue === null) return false;

  switch (cond.operator) {
    case "equals":     return fieldValue === cond.value;
    case "not_equals": return fieldValue !== cond.value;
    case "in": {
      const allowed = cond.value.split(",").map((v) => v.trim());
      return allowed.includes(fieldValue);
    }
    default:
      return false;
  }
}

function matchesConditionTree(issue: JiraIssue, env: SlaEnvironment, tree: SlaConditionTree): boolean {
  // OR of AND-groups
  return tree.groups.some((group) =>
    group.conditions.every((cond) => evaluateCondition(issue, env, cond))
  );
}

// ---------------------------------------------------------------------------
// Time-in-condition calculation
// ---------------------------------------------------------------------------

/**
 * Returns the timestamp when the issue entered the matching condition.
 *
 * Detection only evaluates rules against an issue's *current* status, so for a
 * status-based condition the entry time is exactly when the issue entered its
 * current status (`currentStatusSince`). Non-status conditions have no transition
 * to anchor to, so we fall back to syncedAt as a best-effort entry time.
 */
function getEnteredConditionAt(issue: JiraIssue, rule: SlaRule): Date {
  const hasStatusCondition = rule.conditions.groups.some((group) =>
    group.conditions.some(
      (cond) => cond.field === "status" || cond.field === "status_category"
    )
  );

  if (!hasStatusCondition) {
    return issue.syncedAt;
  }

  return issue.currentStatusSince ?? issue.syncedAt;
}

// ---------------------------------------------------------------------------
// Detection result types
// ---------------------------------------------------------------------------

export type ViolationResult = {
  rule: SlaRule;
  issue: JiraIssue;
  enteredConditionAt: Date;
  elapsedHours: number;
  /** undefined = new violation; SlaViolation id = existing violation needing escalation */
  existingViolationId: string | undefined;
  tier: 1 | 2;
  /** The issue's environment bucket (Production, Demo/Staging, UAT, Other, Not set). */
  environment: SlaEnvironment;
};

// ---------------------------------------------------------------------------
// Main detection function
// ---------------------------------------------------------------------------

/**
 * Pure function — no writes. Returns a list of issues that are currently
 * in violation (new tier-1) or need escalation (tier-2).
 */
export async function detectViolations(projectId: string): Promise<ViolationResult[]> {
  // Load active rules for this project
  const rules = await db
    .select()
    .from(slaRules)
    .where(and(eq(slaRules.projectId, projectId), eq(slaRules.isActive, true)));

  if (rules.length === 0) return [];

  // Load all non-done issues for this project
  const issues = await db
    .select()
    .from(jiraIssues)
    .where(eq(jiraIssues.projectId, projectId));

  const [project] = await db
    .select({ environmentFieldIds: jiraProjects.environmentFieldIds })
    .from(jiraProjects)
    .where(eq(jiraProjects.id, projectId))
    .limit(1);
  const envFieldIds = project?.environmentFieldIds ?? null;
  const envByIssue = new Map(
    issues.map((i) => [i.id, slaEnvironment(i.customFields as Record<string, unknown> | null, envFieldIds)])
  );

  const now = Date.now();
  const results: ViolationResult[] = [];

  for (const rule of rules) {
    const thresholdMs = parseFloat(rule.thresholdHours) * 60 * 60 * 1000;
    // Was a hardcoded 2x; now the rule's own configurable multiplier (still
    // defaults to 2 for existing and new rules alike).
    const escalationMs = thresholdMs * parseFloat(rule.escalationMultiplier);

    // Load existing active violations for this rule (unresolved)
    const activeViolations = await db
      .select()
      .from(slaViolations)
      .where(
        and(
          eq(slaViolations.ruleId, rule.id),
          isNull(slaViolations.resolvedAt)
        )
      );

    const violationByIssue = new Map(
      activeViolations.map((v) => [v.issueId, v])
    );

    for (const issue of issues) {
      // Skip if issue doesn't match this rule's conditions
      const environment = envByIssue.get(issue.id)!;
      if (!matchesConditionTree(issue, environment, rule.conditions)) continue;

      const enteredAt = getEnteredConditionAt(issue, rule);
      const elapsedMs = now - enteredAt.getTime();
      const elapsedHours = elapsedMs / (60 * 60 * 1000);

      const existing = violationByIssue.get(issue.id);

      if (!existing) {
        // No active violation yet — check if threshold is breached
        if (elapsedMs >= thresholdMs) {
          results.push({
            rule,
            issue,
            enteredConditionAt: enteredAt,
            elapsedHours,
            existingViolationId: undefined,
            tier: 1,
            environment,
          });
        }
      } else {
        // Active violation exists
        const alreadyEscalated = existing.escalationNotifiedAt !== null;
        const tier1Sent = existing.notificationSentAt !== null;

        if (!tier1Sent) {
          // Tier-1 notification was never sent (e.g. email failed) — retry
          results.push({
            rule,
            issue,
            enteredConditionAt: enteredAt,
            elapsedHours,
            existingViolationId: existing.id,
            tier: 1,
            environment,
          });
        } else if (!alreadyEscalated && elapsedMs >= escalationMs) {
          results.push({
            rule,
            issue,
            enteredConditionAt: enteredAt,
            elapsedHours,
            existingViolationId: existing.id,
            tier: 2,
            environment,
          });
        }
      }
    }
  }

  return results;
}
