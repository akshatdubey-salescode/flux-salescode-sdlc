import { db } from "@/lib/db";
import { emailNotifications, slaViolations } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import type { ViolationResult } from "./sla-detection";
import { sendMail } from "@/lib/email/send";

// Sent through the SalesCode notification service (src/lib/email/send.ts);
// EMAIL_PROVIDER=resend falls back to Resend.
async function deliver(msg: { to: string[]; cc?: string[]; subject: string; html: string }): Promise<void> {
  const result = await sendMail(msg);
  if (!result.ok) throw new Error(result.error ?? "Email send failed");
}

// ---------------------------------------------------------------------------
// Formatting helpers
// ---------------------------------------------------------------------------

/** Long form for thresholds: "45 mins", "4 hrs", "1 day 6 hrs". */
function formatDuration(hours: number): string {
  const totalMins = Math.round(hours * 60);
  if (totalMins < 60) return `${totalMins} min${totalMins !== 1 ? "s" : ""}`;
  const h = Math.floor(totalMins / 60);
  const m = totalMins % 60;
  if (h < 24) {
    return m === 0
      ? `${h} hr${h !== 1 ? "s" : ""}`
      : `${h} hr${h !== 1 ? "s" : ""} ${m} min`;
  }
  const d = Math.floor(h / 24);
  const rh = h % 24;
  return rh === 0
    ? `${d} day${d !== 1 ? "s" : ""}`
    : `${d} day${d !== 1 ? "s" : ""} ${rh} hr${rh !== 1 ? "s" : ""}`;
}

/** Compact form for "how far over": "40m", "9h", "2d 4h". */
function formatShort(hours: number): string {
  const totalMins = Math.max(0, Math.round(hours * 60));
  if (totalMins < 60) return `${totalMins}m`;
  const h = Math.floor(totalMins / 60);
  if (h < 24) return `${h}h`;
  const d = Math.floor(h / 24);
  const rh = h % 24;
  return rh === 0 ? `${d}d` : `${d}d ${rh}h`;
}

function esc(s: string | null | undefined): string {
  return (s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Keep short metadata ("In Progress", a person's name) on one line. */
const nowrap = (s: string) => esc(s).replace(/ /g, "&nbsp;");

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

function overdueHours(r: ViolationResult): number {
  return Math.max(0, r.elapsedHours - parseFloat(r.rule.thresholdHours));
}

/** "2×" when every escalated rule shares one multiplier, else null. */
function sharedMultiplier(rows: ViolationResult[]): string | null {
  const ms = [...new Set(rows.map((r) => parseFloat(r.rule.escalationMultiplier ?? "2")))];
  return ms.length === 1 && Number.isFinite(ms[0]) ? `${ms[0]}×` : null;
}

// ---------------------------------------------------------------------------
// Subject + HTML. Design approved 2026-12-09: a plain message, a ruled issue
// list, the overdue time as the only accent, one action. Email-safe: tables
// and inline styles only.
// ---------------------------------------------------------------------------

const C = {
  text: "#1f2328",
  body: "#3d444d",
  muted: "#57606a",
  faint: "#6e7781",
  rule: "#e6e8eb",
  link: "#0969da",
  red: "#b42318",
  amber: "#b54708",
};

type DigestContext = {
  projectId: string;
  projectName: string;
  jiraBaseUrl: string;
  appUrl: string;
};

/**
 * One email per rule per run, so the subject names the project and rule and
 * carries the count: "[Zydus SFA] P2: 3 issues past SLA". Escalations go out
 * as their own email.
 */
export function buildDigestSubject(projectName: string, rows: ViolationResult[]): string {
  const rule = rows[0]?.rule.name ?? "SLA";
  const prefix = `[${projectName}] ${rule}:`;
  const escalated = rows.some((r) => r.tier === 2);
  if (escalated) {
    const m = sharedMultiplier(rows);
    return rows.length === 1
      ? `${prefix} ${rows[0].issue.jiraKey} escalated, ${m ? `${m}` : "far"} past SLA`
      : `${prefix} ${rows.length} issues escalated`;
  }
  return rows.length === 1
    ? `${prefix} ${rows[0].issue.jiraKey} is past SLA`
    : `${prefix} ${rows.length} issues past SLA`;
}

export function buildDigestHtml(ctx: DigestContext, rows: ViolationResult[]): string {
  // Escalations first, then the most overdue.
  const sorted = [...rows].sort((a, b) => b.tier - a.tier || overdueHours(b) - overdueHours(a));
  const escalated = sorted.filter((r) => r.tier === 2);
  const isEscalation = escalated.length > 0;
  const n = sorted.length;
  const project = esc(ctx.projectName);
  const jiraBase = ctx.jiraBaseUrl.replace(/\/$/, "");
  const reviewUrl = `${ctx.appUrl.replace(/\/$/, "")}/projects/${ctx.projectId}?tab=sla-engine`;

  const m = sharedMultiplier(escalated);
  const ruleName = esc(sorted[0]?.rule.name ?? "SLA");
  const where = `under ${ruleName} in ${project}`;
  const heading = isEscalation
    ? `<span style="color:${C.red};">Escalated:</span> ${n} ${plural(n, "issue", "issues")} ${where} ${plural(n, "is", "are")} ${m ? `more than ${m}` : "far"} past ${plural(n, "its", "their")} SLA`
    : `${n} ${plural(n, "issue", "issues")} ${where} ${plural(n, "is", "are")} past ${plural(n, "its", "their")} SLA`;
  const lede = isEscalation
    ? `${plural(n, "This", "These")} already went out as a breach and ${plural(n, "is", "are")} still open. Please act on ${plural(n, "it", "them")} or reassign today.`
    : `${plural(n, "It has", "Each has")} been unresolved longer than its rule allows. An update or a reassignment now keeps it from escalating.`;

  const keys = sorted.map((r) => r.issue.jiraKey);
  const longest = Math.max(...sorted.map(overdueHours));
  const preheader = `${keys.slice(0, 3).join(", ")}${keys.length > 3 ? ` and ${keys.length - 3} more` : ""} ${plural(n, "is", "are")} past SLA. Longest is ${formatShort(longest)} over.`;

  const rowsHtml = sorted
    .map((r) => {
      const url = `${jiraBase}/browse/${encodeURIComponent(r.issue.jiraKey)}`;
      const env = r.environment;
      const envHtml =
        !env || env === "Not set"
          ? ""
          : env === "Production"
            ? ` &middot; <span style="color:${C.red};font-weight:600;">Production</span>`
            : ` &middot; ${nowrap(env)}`;
      const kind = [r.issue.priority, r.issue.issueType].filter(Boolean).join(" ");
      const assignee = r.issue.assigneeName?.trim();
      const meta =
        `<a href="${url}" style="color:${C.link};text-decoration:none;">${esc(r.issue.jiraKey)}</a>` +
        envHtml +
        (kind ? ` &middot; ${nowrap(kind)}` : "") +
        (r.issue.status ? ` &middot; ${nowrap(r.issue.status)}` : "") +
        ` &middot; ${assignee ? nowrap(assignee) : `<span style="color:${C.faint};">Unassigned</span>`}`;
      const overColor = r.tier === 2 ? C.red : C.amber;

      return `
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-bottom:1px solid ${C.rule};"><tr>
      <td style="padding:16px 16px 16px 0;vertical-align:top;">
        <a href="${url}" style="font-size:15px;line-height:1.45;font-weight:600;color:${C.text};text-decoration:none;">${esc(r.issue.summary)}</a>
        <div style="font-size:13px;line-height:1.6;color:${C.muted};padding-top:4px;">${meta}</div>
      </td>
      <td align="right" style="padding:16px 0;vertical-align:top;white-space:nowrap;">
        <div style="font-size:14px;font-weight:600;color:${overColor};">${formatShort(overdueHours(r))} over</div>
        <div style="font-size:12px;color:${C.muted};padding-top:4px;">SLA ${formatDuration(parseFloat(r.rule.thresholdHours))}</div>
      </td>
    </tr></table>`;
    })
    .join("");

  const ruleNames = [...new Set(sorted.map((r) => r.rule.name))];
  const rulesText =
    ruleNames.map((x) => `<strong style="font-weight:600;color:${C.body};">${esc(x)}</strong>`).join(", ") +
    ` ${plural(ruleNames.length, "rule", "rules")}`;

  return `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"></head>
<body style="margin:0;padding:0;background:#ffffff;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#ffffff;">
<tr><td align="center" style="padding:40px 24px 48px;">
<table role="presentation" width="560" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:560px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;color:${C.text};">

  <tr><td style="display:none;font-size:1px;line-height:1px;max-height:0;overflow:hidden;color:#ffffff;">${esc(preheader)}</td></tr>

  <tr><td style="font-size:13px;color:${C.muted};padding-bottom:28px;">Flux SLA Engine</td></tr>

  <tr><td style="font-size:20px;line-height:1.35;font-weight:600;letter-spacing:-0.2px;padding-bottom:8px;">${heading}</td></tr>
  <tr><td style="font-size:14px;line-height:1.6;color:${C.body};padding-bottom:28px;">${lede}</td></tr>

  <tr><td style="border-top:1px solid ${C.rule};">${rowsHtml}
  </td></tr>

  <tr><td style="padding-top:28px;">
    <a href="${reviewUrl}" style="display:inline-block;background:${C.text};color:#ffffff;font-size:14px;font-weight:600;text-decoration:none;padding:10px 18px;border-radius:6px;">Review in Flux</a>
  </td></tr>

  <tr><td style="padding-top:40px;font-size:12px;line-height:1.6;color:${C.muted};">
    Everyone responsible for these issues is on this email. Reply all to discuss with them.<br>
    You're on it as an assignee, reporter or listed recipient of the ${rulesText} in ${project}. Rules and recipients live under ${project} &rarr; SLA Engine in Flux.
  </td></tr>

</table>
</td></tr>
</table>
</body>
</html>`;
}
// ---------------------------------------------------------------------------
// Recipients: one email per rule per run, everyone on it together
// ---------------------------------------------------------------------------

export type SlaRuleAlert = {
  /** Exactly one address: the notification service sends a separate copy per To. */
  to: string;
  cc: string[];
  violations: ViolationResult[];
  /** Map from violation key (ruleId:issueId) to the DB violation row id */
  violationIds: Map<string, string>;
};

/**
 * Who gets a rule's email. To is the rule's first additional recipient, else
 * the assignee of the most overdue issue (skipping anyone on leave), else a
 * reporter. Everyone else involved goes on Cc, deduped and lower-cased.
 * Returns null when nobody is left to notify.
 */
export function pickRecipients(
  rows: ViolationResult[],
  onLeave: (email: string | null | undefined) => boolean
): { to: string; cc: string[]; assigneesOnLeave: number } | null {
  if (rows.length === 0) return null;
  const rule = rows[0].rule;
  const byOverdue = [...rows].sort((a, b) => overdueHours(b) - overdueHours(a));
  let assigneesOnLeave = 0;

  const ordered: (string | null | undefined)[] = [...rule.additionalEmails];
  if (rule.notifyAssignee) {
    for (const r of byOverdue) {
      if (!r.issue.assigneeEmail) continue;
      // On leave: leave them off, but the rest of the rule's people still hear about it.
      if (onLeave(r.issue.assigneeEmail)) assigneesOnLeave++;
      else ordered.push(r.issue.assigneeEmail);
    }
  }
  if (rule.notifyReporter) for (const r of byOverdue) ordered.push(r.issue.reporterEmail);

  const all = [...new Set(ordered.map((e) => e?.trim().toLowerCase()).filter((e): e is string => !!e))];
  if (all.length === 0) return null;
  return { to: all[0], cc: all.slice(1), assigneesOnLeave };
}

/**
 * Sends one rule's email (To + Cc). On success sets
 * sla_violations.notificationSentAt / escalationNotifiedAt; either way records
 * one email_notifications row per recipient per violation.
 */
export async function sendSlaRuleEmail(
  project: { id: string; name: string; jiraBaseUrl: string },
  alert: SlaRuleAlert,
  appUrl: string
): Promise<{ sent: boolean; error?: string }> {
  const { violations } = alert;
  const recipients = [alert.to, ...alert.cc];

  const subject = buildDigestSubject(project.name, violations);
  const html = buildDigestHtml(
    { projectId: project.id, projectName: project.name, jiraBaseUrl: project.jiraBaseUrl, appUrl },
    violations
  );

  const maxAttempts = 3;
  let lastErr: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      await deliver({ to: [alert.to], cc: alert.cc, subject, html });
      lastErr = undefined;
      break;
    } catch (err) {
      lastErr = err;
      if (attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 1000 * attempt));
      }
    }
  }

  const dbId = (v: ViolationResult) =>
    v.existingViolationId ?? alert.violationIds.get(`${v.rule.id}:${v.issue.id}`);

  if (lastErr !== undefined) {
    const errorMessage = lastErr instanceof Error ? lastErr.message : String(lastErr);
    const failedAt = new Date();
    const rowsToInsert = violations.flatMap((v) => {
      const id = dbId(v);
      return id
        ? recipients.map((email) => ({
            slaViolationId: id,
            recipientEmail: email,
            subject,
            status: "failed",
            errorMessage,
            sentAt: failedAt,
          }))
        : [];
    });
    if (rowsToInsert.length) await db.insert(emailNotifications).values(rowsToInsert);
    return { sent: false, error: errorMessage };
  }

  const sentAt = new Date();
  for (const v of violations) {
    const id = dbId(v);
    if (!id) continue;
    if (v.tier === 1) {
      await db
        .update(slaViolations)
        .set({ notificationSentAt: sentAt, notificationStatus: "sent" })
        .where(eq(slaViolations.id, id));
    } else {
      await db
        .update(slaViolations)
        .set({ escalationNotifiedAt: sentAt })
        .where(eq(slaViolations.id, id));
    }
  }
  const sentRows = violations.flatMap((v) => {
    const id = dbId(v);
    return id
      ? recipients.map((email) => ({ slaViolationId: id, recipientEmail: email, subject, status: "sent", sentAt }))
      : [];
  });
  if (sentRows.length) await db.insert(emailNotifications).values(sentRows);

  return { sent: true };
}
