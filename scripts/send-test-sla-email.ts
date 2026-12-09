/**
 * Sends sample SLA rule emails (a breach and an escalation) through the
 * configured email provider (notification service by default). Uses fake
 * rule/issue data and no violation ids, so nothing is written to the database.
 *
 * Run: ./node_modules/.bin/tsx --env-file=.env.local scripts/send-test-sla-email.ts to@example.com [cc@example.com ...]
 */

import { sendSlaRuleEmail } from "../src/lib/services/sla-email";
import type { ViolationResult } from "../src/lib/services/sla-detection";

const H = 3600_000;

function sample(
  key: string,
  summary: string,
  o: { hours: number; tier: 1 | 2; env: string; status: string; assignee: string | null }
): ViolationResult {
  return {
    rule: { id: "test-rule", name: "P2", thresholdHours: "24", escalationMultiplier: "2" },
    issue: {
      id: key,
      jiraKey: key,
      summary,
      status: o.status,
      priority: "P2",
      issueType: "Bug",
      assigneeName: o.assignee,
    },
    enteredConditionAt: new Date(Date.now() - o.hours * H),
    elapsedHours: o.hours,
    existingViolationId: undefined,
    tier: o.tier,
    environment: o.env,
  } as unknown as ViolationResult;
}

async function main() {
  const [to, ...cc] = process.argv.slice(2);
  if (!to) throw new Error("Usage: send-test-sla-email.ts <to> [cc...]");

  const project = { id: "test-project", name: "SLA Engine Test", jiraBaseUrl: "https://example.atlassian.net" };
  const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000";
  const send = (violations: ViolationResult[]) =>
    sendSlaRuleEmail(project, { to, cc, violations, violationIds: new Map() }, appUrl);

  const breach = await send([
    sample("TEST-1423", "[TEST] Order sync fails for distributors with more than 500 SKUs", { hours: 76, tier: 1, env: "Production", status: "Open", assignee: "Test Assignee" }),
    sample("TEST-1411", "[TEST] Beat plan screen shows yesterday's outlets after midnight", { hours: 26, tier: 1, env: "Demo/Staging", status: "In Progress", assignee: null }),
  ]);
  console.log("breach", breach);

  const escalation = await send([
    sample("TEST-1423", "[TEST] Order sync fails for distributors with more than 500 SKUs", { hours: 104, tier: 2, env: "Production", status: "Open", assignee: "Test Assignee" }),
  ]);
  console.log("escalation", escalation);

  process.exit(breach.sent && escalation.sent ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
