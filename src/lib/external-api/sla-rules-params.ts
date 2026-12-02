// Body parsing for POST /api/v1/sla-rules. Strict: a bad field gets a 400
// naming it. Docs: ./docs/sla-rules-write.ts — keep in sync.

import type { SlaConditionTree } from "@/lib/db/schema";
import { validateConditionTree } from "@/lib/sla/conditions";

const MAX_NAME_LEN = 200;
const MAX_DESCRIPTION_LEN = 2000;
const MAX_ADDITIONAL_EMAILS = 50;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

type Parsed<T> = { ok: true; value: T } | { ok: false; message: string };

export type CreateSlaRuleInput = {
  project: string;
  name: string;
  description: string | null;
  conditions: SlaConditionTree;
  thresholdHours: number;
  escalationMultiplier: number;
  notifyAssignee: boolean;
  notifyReporter: boolean;
  additionalEmails: string[];
};

export function parseCreateSlaRuleBody(body: unknown): Parsed<CreateSlaRuleInput> {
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
