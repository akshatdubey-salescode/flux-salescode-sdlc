import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  jiraProjects,
  slaRules,
  slaViolations,
  jiraIssues,
} from "@/lib/db/schema";
import { detectViolations } from "@/lib/services/sla-detection";
import { pickRecipients, sendSlaRuleEmail } from "@/lib/services/sla-email";
import { loadAbsencesByEmail } from "@/lib/keka/absence";

// ---------------------------------------------------------------------------
// Auth — CRON_SECRET bearer token, no Clerk session required
// ---------------------------------------------------------------------------

function authorized(req: Request): boolean {
  const auth = req.headers.get("authorization") ?? "";
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  return auth === `Bearer ${secret}`;
}

// ---------------------------------------------------------------------------
// GET|POST /api/cron/sla-check — Vercel Cron calls GET (schedule in vercel.json)
// ---------------------------------------------------------------------------

export const maxDuration = 300; // Vercel caps this to the plan's actual max if lower.

export async function GET(req: Request) {
  return POST(req);
}

export async function POST(req: Request) {
  if (!authorized(req)) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  // "Review in Flux" link target in the emails.
  const appUrl = (process.env.NEXT_PUBLIC_APP_URL ?? new URL(req.url).origin).replace(/\/$/, "");

  const runStats = {
    projectsChecked: 0,
    issuesChecked: 0,
    newViolations: 0,
    escalations: 0,
    emailsSent: 0,
    emailsFailed: 0,
    assigneesOnLeaveSkipped: 0,
    errors: [] as string[],
  };

  // Keka leave guard — don't ping an assignee who is out. Attendance lags by a
  // day, so a 2-day window (yesterday + today) is used as a "currently on leave"
  // proxy. Reporters / additional recipients are still notified. (A proper leave
  // API would let us suppress proactively; until then this is after-the-fact.)
  const nowDay = new Date();
  const todayStr = nowDay.toISOString().slice(0, 10);
  const yesterdayStr = new Date(nowDay.getTime() - 86_400_000)
    .toISOString()
    .slice(0, 10);
  const recentAbsence = await loadAbsencesByEmail(yesterdayStr, todayStr);
  const onLeave = (email: string | null | undefined): boolean => {
    if (!email) return false;
    const set = recentAbsence.get(email.toLowerCase());
    return !!set && set.size > 0;
  };

  // 1. Load all projects that have at least one active SLA rule
  const projectsWithRules = await db
    .selectDistinct({ id: jiraProjects.id, name: jiraProjects.name, jiraBaseUrl: jiraProjects.jiraBaseUrl })
    .from(jiraProjects)
    .innerJoin(
      slaRules,
      and(eq(slaRules.projectId, jiraProjects.id), eq(slaRules.isActive, true))
    )
    .where(eq(jiraProjects.isActive, true));

  runStats.projectsChecked = projectsWithRules.length;

  for (const project of projectsWithRules) {
    try {
      // 2. Run violation detection for this project
      const violations = await detectViolations(project.id);

      // Count issues checked for this project
      const issueCount = await db
        .select({ id: jiraIssues.id })
        .from(jiraIssues)
        .where(eq(jiraIssues.projectId, project.id));
      runStats.issuesChecked += issueCount.length;

      if (violations.length === 0) continue;

      // 3. Insert new violation rows; collect DB ids for all violations
      // Maps "ruleId:issueId" → slaViolations.id (for newly inserted rows)
      const newViolationIds = new Map<string, string>();

      for (const v of violations) {
        if (v.existingViolationId) continue; // already in DB

        const [inserted] = await db
          .insert(slaViolations)
          .values({
            ruleId: v.rule.id,
            issueId: v.issue.id,
            enteredConditionAt: v.enteredConditionAt,
            violatedAt: new Date(),
            thresholdHoursSnapshot: String(parseFloat(v.rule.thresholdHours)),
            actualHours: String(v.elapsedHours),
            notificationStatus: "pending",
          })
          .onConflictDoNothing()
          .returning({ id: slaViolations.id });

        if (inserted) {
          newViolationIds.set(`${v.rule.id}:${v.issue.id}`, inserted.id);
          runStats.newViolations++;
        }
      }

      // 4. Filter to violations that need notification
      const needsNotification = violations.filter((v) => {
        if (v.tier === 1) {
          // Either newly inserted, or existing violation whose tier-1 email never sent
          return (
            newViolationIds.has(`${v.rule.id}:${v.issue.id}`) ||
            v.existingViolationId !== undefined
          );
        }
        // Tier 2 — existing violation needing escalation
        return v.existingViolationId !== undefined;
      });

      if (needsNotification.length === 0) continue;

      runStats.escalations += violations.filter((v) => v.tier === 2).length;

      // 5. One email per rule per run, with breaches and escalations sent
      //    separately. Everyone responsible is on the same email (To + Cc)
      //    so reply-all reaches all of them.
      const groups = new Map<string, typeof needsNotification>();
      for (const v of needsNotification) {
        const key = `${v.rule.id}:${v.tier}`;
        groups.set(key, [...(groups.get(key) ?? []), v]);
      }

      // 6. Send
      for (const rows of groups.values()) {
        const picked = pickRecipients(rows, onLeave);
        if (!picked) continue;
        runStats.assigneesOnLeaveSkipped += picked.assigneesOnLeave;

        const violationIds = new Map<string, string>();
        for (const v of rows) {
          const id = v.existingViolationId ?? newViolationIds.get(`${v.rule.id}:${v.issue.id}`);
          if (id) violationIds.set(`${v.rule.id}:${v.issue.id}`, id);
        }

        const result = await sendSlaRuleEmail(
          project,
          { to: picked.to, cc: picked.cc, violations: rows, violationIds },
          appUrl
        );
        if (result.sent) {
          runStats.emailsSent++;
        } else {
          runStats.emailsFailed++;
          runStats.errors.push(`Email for rule "${rows[0].rule.name}" (to ${picked.to}): ${result.error}`);
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      runStats.errors.push(`Project ${project.name}: ${msg}`);
    }
  }

  return Response.json(runStats);
}
