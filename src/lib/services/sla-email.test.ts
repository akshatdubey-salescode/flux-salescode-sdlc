// Run: ./node_modules/.bin/tsx --test "src/lib/services/sla-email.test.ts"
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildDigestHtml, buildDigestSubject, pickRecipients } from "./sla-email";
import type { ViolationResult } from "./sla-detection";

type Opts = Partial<{ hours: number; tier: 1 | 2; assignee: string | null; reporter: string | null }>;
const rule = (o: Partial<{ additionalEmails: string[]; notifyAssignee: boolean; notifyReporter: boolean }> = {}) => ({
  id: "r1",
  name: "P2",
  thresholdHours: "24",
  escalationMultiplier: "2",
  additionalEmails: o.additionalEmails ?? [],
  notifyAssignee: o.notifyAssignee ?? true,
  notifyReporter: o.notifyReporter ?? true,
});
const row = (r: ReturnType<typeof rule>, key: string, o: Opts = {}) =>
  ({
    rule: r,
    issue: {
      id: key,
      jiraKey: key,
      summary: `Summary ${key}`,
      status: "Open",
      priority: "P2",
      issueType: "Bug",
      assigneeName: o.assignee ? "Someone" : null,
      assigneeEmail: o.assignee ?? null,
      reporterEmail: o.reporter ?? null,
    },
    elapsedHours: o.hours ?? 30,
    tier: o.tier ?? 1,
    environment: "Production",
    existingViolationId: undefined,
    enteredConditionAt: new Date(),
  }) as unknown as ViolationResult;

const nobodyOnLeave = () => false;

test("To is the rule's first additional recipient; everyone else is Cc, deduped", () => {
  const r = rule({ additionalEmails: ["Harleen@salescode.ai", "garima@salescode.ai"] });
  const got = pickRecipients(
    [
      row(r, "A-1", { hours: 30, assignee: "a1@salescode.ai", reporter: "rep@salescode.ai" }),
      row(r, "A-2", { hours: 80, assignee: "a2@salescode.ai", reporter: "garima@salescode.ai" }),
    ],
    nobodyOnLeave
  );
  assert.deepEqual(got, {
    to: "harleen@salescode.ai",
    cc: ["garima@salescode.ai", "a2@salescode.ai", "a1@salescode.ai", "rep@salescode.ai"],
    assigneesOnLeave: 0,
  });
});

test("Without additional recipients, To is the most overdue assignee not on leave", () => {
  const r = rule();
  const onLeave = (e: string | null | undefined) => e === "a2@salescode.ai";
  const got = pickRecipients(
    [
      row(r, "A-1", { hours: 30, assignee: "a1@salescode.ai" }),
      row(r, "A-2", { hours: 90, assignee: "a2@salescode.ai" }),
      row(r, "A-3", { hours: 50, assignee: "a3@salescode.ai", reporter: "rep@salescode.ai" }),
    ],
    onLeave
  );
  assert.equal(got?.to, "a3@salescode.ai");
  assert.deepEqual(got?.cc, ["a1@salescode.ai", "rep@salescode.ai"]);
  assert.equal(got?.assigneesOnLeave, 1);
});

test("Falls back to a reporter, and returns null when nobody is left", () => {
  const r = rule();
  assert.equal(pickRecipients([row(r, "A-1", { reporter: "rep@salescode.ai" })], nobodyOnLeave)?.to, "rep@salescode.ai");
  const quiet = rule({ notifyAssignee: false, notifyReporter: false });
  assert.equal(pickRecipients([row(quiet, "A-1", { assignee: "a@salescode.ai" })], nobodyOnLeave), null);
});

test("Subjects lead with project and rule and carry the count", () => {
  const r = rule();
  assert.equal(buildDigestSubject("Zydus SFA", [row(r, "ZYD-1"), row(r, "ZYD-2")]), "[Zydus SFA] P2: 2 issues past SLA");
  assert.equal(buildDigestSubject("Zydus SFA", [row(r, "ZYD-1")]), "[Zydus SFA] P2: ZYD-1 is past SLA");
  assert.equal(buildDigestSubject("Zydus SFA", [row(r, "ZYD-1", { tier: 2 })]), "[Zydus SFA] P2: ZYD-1 escalated, 2× past SLA");
  assert.equal(
    buildDigestSubject("Zydus SFA", [row(r, "ZYD-1", { tier: 2 }), row(r, "ZYD-2", { tier: 2 })]),
    "[Zydus SFA] P2: 2 issues escalated"
  );
});

test("HTML escapes issue text", () => {
  const r = rule();
  const bad = row(r, "ZYD-1");
  (bad.issue as { summary: string }).summary = `<script>x</script>`;
  const html = buildDigestHtml({ projectId: "p", projectName: "Zydus SFA", jiraBaseUrl: "https://j", appUrl: "https://a" }, [bad]);
  assert.ok(!html.includes("<script>"));
  assert.ok(html.includes("&lt;script&gt;"));
});
