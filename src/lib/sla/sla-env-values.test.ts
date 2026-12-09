// Run: ./node_modules/.bin/tsx --test "src/lib/sla/sla-env-values.test.ts"
import { test } from "node:test";
import assert from "node:assert/strict";
import { slaEnvironment } from "./environment";
import { validateConditionTree, validateConditionValues, type SlaFieldValues } from "./conditions";
import type { SlaConditionTree } from "@/lib/db/schema";

test("slaEnvironment buckets Jira environment values", () => {
  const sys = (v: unknown) => slaEnvironment({ environment: v }, null);
  assert.equal(sys("Production"), "Production");
  assert.equal(sys("prod"), "Production");
  assert.equal(sys("PRD"), "Production");
  assert.equal(sys("Demo"), "Demo/Staging");
  assert.equal(sys("Staging (LOB: zydus)"), "Demo/Staging");
  assert.equal(sys("stage"), "Demo/Staging");
  assert.equal(sys("UAT"), "UAT");
  assert.equal(sys("Test"), "Other");
  assert.equal(sys(""), "Not set");
  assert.equal(sys(null), "Not set");
  assert.equal(slaEnvironment(null, null), "Not set");
});

test("slaEnvironment prefers the Environment dropdown over the system field", () => {
  const cf = { customfield_1: { value: "UAT" }, environment: "prod" };
  assert.equal(slaEnvironment(cf, ["customfield_1"]), "UAT");
  assert.equal(slaEnvironment({ customfield_1: null, environment: "prod" }, ["customfield_1"]), "Production");
});

const KNOWN: SlaFieldValues = {
  status: ["In Progress", "Open"],
  status_category: ["Done", "In Progress", "To Do"],
  issue_type: ["Bug"],
  priority: ["P1", "P2"],
  environment: ["Production", "Demo/Staging", "UAT", "Other", "Not set"],
};

const tree = (conditions: SlaConditionTree["groups"][0]["conditions"]): SlaConditionTree => ({
  operator: "OR",
  groups: [{ operator: "AND", conditions }],
});

test("validateConditionValues rejects wrong-case status values and suggests the right ones", () => {
  const t = tree([{ field: "status", operator: "in", value: "open,in progress" }]);
  const err = validateConditionValues(t, KNOWN);
  assert.ok(err);
  assert.match(err!, /"open", "in progress"/);
  assert.match(err!, /Did you mean "Open", "In Progress"\?/);
});

test("validateConditionValues accepts exact values, environment and dates", () => {
  const t = tree([
    { field: "status", operator: "in", value: "Open, In Progress" },
    { field: "priority", operator: "equals", value: "P2" },
    { field: "environment", operator: "not_equals", value: "Not set" },
    { field: "created_at", operator: "on_or_after", value: "2026-01-01" },
  ]);
  assert.equal(validateConditionTree(t), true);
  assert.equal(validateConditionValues(t, KNOWN), null);
});

test("validateConditionValues rejects unknown environment and issue type", () => {
  assert.ok(validateConditionValues(tree([{ field: "environment", operator: "equals", value: "prod" }]), KNOWN));
  assert.ok(validateConditionValues(tree([{ field: "issue_type", operator: "equals", value: "bug" }]), KNOWN));
});
