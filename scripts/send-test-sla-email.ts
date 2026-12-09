/**
 * Sends one sample SLA breach digest through the configured email provider
 * (notification service by default). Uses fake rule/issue data and no
 * violation ids, so nothing is written to the database.
 *
 * Run: ./node_modules/.bin/tsx --env-file=.env.local scripts/send-test-sla-email.ts you@example.com
 */

import { sendSLADigestEmail } from "../src/lib/services/sla-email";
import type { ViolationResult } from "../src/lib/services/sla-detection";

async function main() {
  const to = process.argv[2];
  if (!to) throw new Error("Usage: send-test-sla-email.ts <recipient>");

  const violation = {
    rule: { id: "test-rule", name: "P2 (test)", thresholdHours: "24" },
    issue: {
      id: "test-issue",
      jiraKey: "TEST-123",
      summary: "[TEST] SLA email via notification service, please ignore",
      assigneeName: "Test Assignee",
    },
    enteredConditionAt: new Date(Date.now() - 30 * 3600_000),
    elapsedHours: 30,
    existingViolationId: undefined,
    tier: 1,
    environment: "Production",
  } as unknown as ViolationResult;

  const result = await sendSLADigestEmail(
    "SLA Engine Test",
    { email: to, violations: [violation], violationIds: new Map() },
    "https://example.atlassian.net"
  );
  console.log(result);
  process.exit(result.sent ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
