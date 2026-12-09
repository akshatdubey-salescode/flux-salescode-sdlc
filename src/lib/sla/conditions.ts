import type { SlaConditionTree } from "@/lib/db/schema";

// Shape check for an SLA rule's condition tree (OR of AND-groups). Shared by
// the session-authed /api/projects/[id]/sla-rules route and the token-authed
// POST /api/v1/sla-rules so both accept exactly the same rules.

export const SLA_CONDITION_FIELDS = ["status", "status_category", "issue_type", "priority", "environment", "created_at"] as const;
export const SLA_TEXT_OPERATORS = ["equals", "not_equals", "in"] as const;
export const SLA_DATE_OPERATORS = ["on_or_after", "on_or_before", "on_date"] as const;
const VALID_OPERATORS = [...SLA_TEXT_OPERATORS, ...SLA_DATE_OPERATORS] as const;
const CALENDAR_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function validateConditionTree(tree: unknown): tree is SlaConditionTree {
  if (!tree || typeof tree !== "object") return false;
  const t = tree as Record<string, unknown>;
  if (t.operator !== "OR") return false;
  if (!Array.isArray(t.groups) || t.groups.length === 0) return false;

  for (const group of t.groups as unknown[]) {
    if (!group || typeof group !== "object") return false;
    const g = group as Record<string, unknown>;
    if (g.operator !== "AND") return false;
    if (!Array.isArray(g.conditions) || g.conditions.length === 0) return false;

    for (const cond of g.conditions as unknown[]) {
      if (!cond || typeof cond !== "object") return false;
      const c = cond as Record<string, unknown>;
      if (!(SLA_CONDITION_FIELDS as readonly string[]).includes(c.field as string)) return false;
      if (!(VALID_OPERATORS as readonly string[]).includes(c.operator as string)) return false;
      if (typeof c.value !== "string" || !c.value.trim()) return false;

      // "created_at" only takes a date operator with a calendar-date value,
      // and vice versa — keeps a text field from ending up with e.g.
      // "on_or_after" or a date field from ending up with "equals".
      const isDateField = c.field === "created_at";
      const isDateOperator = (SLA_DATE_OPERATORS as readonly string[]).includes(c.operator as string);
      if (isDateField !== isDateOperator) return false;
      if (isDateField && !CALENDAR_DATE_RE.test(c.value)) return false;
    }
  }
  return true;
}

/** Fields whose values must be picked from the project's known Jira values. */
export const SLA_PICKLIST_FIELDS = ["status", "status_category", "issue_type", "priority", "environment"] as const;
export type SlaPicklistField = (typeof SLA_PICKLIST_FIELDS)[number];
export type SlaFieldValues = Record<SlaPicklistField, string[]>;

const FIELD_LABELS: Record<SlaPicklistField, string> = {
  status: "Status",
  status_category: "Status Category",
  issue_type: "Issue Type",
  priority: "Priority",
  environment: "Environment",
};

/** Split a stored condition value into its individual values ("in" is comma-separated). */
export function conditionValues(operator: string, value: string): string[] {
  return operator === "in"
    ? value.split(",").map((v) => v.trim()).filter(Boolean)
    : [value.trim()];
}

/**
 * Detection matches values exactly (case-sensitive), so a typed "open" never
 * matches Jira's "Open". Reject any value that isn't one of the project's
 * known values for that field. Returns an error message, or null when valid.
 * Call after validateConditionTree.
 */
export function validateConditionValues(tree: SlaConditionTree, known: SlaFieldValues): string | null {
  for (const group of tree.groups) {
    for (const cond of group.conditions) {
      if (!(SLA_PICKLIST_FIELDS as readonly string[]).includes(cond.field)) continue;
      const field = cond.field as SlaPicklistField;
      const allowed = known[field] ?? [];
      const bad = conditionValues(cond.operator, cond.value).filter((v) => !allowed.includes(v));
      if (bad.length === 0) continue;
      const hint = bad
        .map((b) => allowed.find((a) => a.toLowerCase() === b.toLowerCase()))
        .filter(Boolean);
      return (
        `${FIELD_LABELS[field]} value${bad.length > 1 ? "s" : ""} ${bad.map((b) => `"${b}"`).join(", ")} ` +
        `${bad.length > 1 ? "don't" : "doesn't"} exist in this project (values are case-sensitive).` +
        (hint.length ? ` Did you mean ${hint.map((h) => `"${h}"`).join(", ")}?` : "") +
        ` Valid values: ${allowed.length ? allowed.map((a) => `"${a}"`).join(", ") : "none synced yet"}.`
      );
    }
  }
  return null;
}
