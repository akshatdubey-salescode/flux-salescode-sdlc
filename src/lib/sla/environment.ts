import { ENV_UNSET, resolveEnvironment } from "@/lib/bug-summary";

// SLA rules group Jira's free-text Environment into a few fixed buckets, so a
// rule says "Environment is Production" instead of listing every spelling
// ("Production", "prod", "PRD", ...). Labels are stored as-is in rule
// conditions, so don't rename them without migrating sla_rules.conditions.
export const SLA_ENVIRONMENTS = ["Production", "Demo/Staging", "UAT", "Other", "Not set"] as const;
export type SlaEnvironment = (typeof SLA_ENVIRONMENTS)[number];

/**
 * Bucket an issue's environment. Reads the project's discovered "Environment"
 * dropdown first, then Jira's system environment field (same precedence as the
 * Bug Board, via resolveEnvironment).
 */
export function slaEnvironment(
  customFields: Record<string, unknown> | null | undefined,
  environmentFieldIds: string[] | null
): SlaEnvironment {
  const label = resolveEnvironment(customFields, environmentFieldIds);
  if (label === ENV_UNSET) return "Not set";
  if (label === "Prod") return "Production";
  if (label === "UAT") return "UAT";
  if (label === "Demo" || /\bstag(e|ing)?\b|\bstg\b/i.test(label)) return "Demo/Staging";
  return "Other";
}
