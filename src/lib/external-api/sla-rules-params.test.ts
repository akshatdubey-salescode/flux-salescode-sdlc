// Run: ./node_modules/.bin/tsx --test "src/lib/external-api/sla-rules-params.test.ts"
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseCreateSlaRuleBody } from "./sla-rules-params";

const CONDITIONS = {
  operator: "OR",
  groups: [
    {
      operator: "AND",
      conditions: [
        { field: "priority", operator: "equals", value: "P1" },
        { field: "created_at", operator: "on_or_after", value: "2026-01-01" },
      ],
    },
  ],
};
const VALID = { project: " PROM ", name: " P1 stuck ", conditions: CONDITIONS, thresholdHours: 24 };

test("applies defaults to a minimal body", () => {
  const r = parseCreateSlaRuleBody(VALID);
  assert.ok(r.ok);
  assert.deepEqual(r.value, {
    project: "PROM",
    name: "P1 stuck",
    description: null,
    conditions: CONDITIONS,
    thresholdHours: 24,
    escalationMultiplier: 2,
    notifyAssignee: true,
    notifyReporter: false,
    additionalEmails: [],
  });
});

test("keeps optional fields and dedupes emails", () => {
  const r = parseCreateSlaRuleBody({
    ...VALID,
    description: "  stuck P1s ",
    thresholdHours: 0.5,
    escalationMultiplier: 3,
    notifyAssignee: false,
    notifyReporter: true,
    additionalEmails: ["a@x.ai", " a@x.ai ", "b@x.ai"],
  });
  assert.ok(r.ok);
  assert.equal(r.value.description, "stuck P1s");
  assert.equal(r.value.thresholdHours, 0.5);
  assert.equal(r.value.escalationMultiplier, 3);
  assert.equal(r.value.notifyAssignee, false);
  assert.equal(r.value.notifyReporter, true);
  assert.deepEqual(r.value.additionalEmails, ["a@x.ai", "b@x.ai"]);
});

test("rejects bad input with a message naming the field", () => {
  const badCond = (c: object) => ({ ...VALID, conditions: { operator: "OR", groups: [{ operator: "AND", conditions: [c] }] } });
  const cases: [unknown, string][] = [
    [null, "JSON object"],
    [[], "JSON object"],
    [{ ...VALID, project: "" }, "'project'"],
    [{ ...VALID, name: "  " }, "'name'"],
    [{ ...VALID, name: "x".repeat(201) }, "'name'"],
    [{ ...VALID, description: 5 }, "'description'"],
    [{ ...VALID, conditions: undefined }, "'conditions'"],
    [{ ...VALID, conditions: { operator: "AND", groups: [] } }, "'conditions'"],
    [badCond({ field: "assignee", operator: "equals", value: "x" }), "'conditions'"],
    [badCond({ field: "status", operator: "on_date", value: "2026-01-01" }), "'conditions'"],
    [badCond({ field: "created_at", operator: "equals", value: "2026-01-01" }), "'conditions'"],
    [badCond({ field: "created_at", operator: "on_date", value: "01/01/2026" }), "'conditions'"],
    [badCond({ field: "priority", operator: "equals", value: " " }), "'conditions'"],
    [{ ...VALID, thresholdHours: 0 }, "'thresholdHours'"],
    [{ ...VALID, thresholdHours: "24" }, "'thresholdHours'"],
    [{ ...VALID, thresholdHours: 2_000_000 }, "'thresholdHours'"],
    [{ ...VALID, escalationMultiplier: 1 }, "'escalationMultiplier'"],
    [{ ...VALID, escalationMultiplier: 101 }, "'escalationMultiplier'"],
    [{ ...VALID, notifyAssignee: "yes" }, "'notifyAssignee'"],
    [{ ...VALID, additionalEmails: "a@x.ai" }, "'additionalEmails'"],
    [{ ...VALID, additionalEmails: ["not-an-email"] }, "'additionalEmails'"],
  ];
  for (const [body, needle] of cases) {
    const r = parseCreateSlaRuleBody(body);
    assert.ok(!r.ok, JSON.stringify(body));
    assert.ok(r.message.includes(needle), `${JSON.stringify(body)}: ${r.message}`);
  }
});
