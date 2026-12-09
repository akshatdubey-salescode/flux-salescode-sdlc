/**
 * The one place Flux hands an email to a provider.
 *
 * Default provider is the in-house SalesCode notification service. Resend is
 * kept behind EMAIL_PROVIDER=resend as a fallback while the switch settles, and
 * will be removed once the new path has run cleanly in production.
 *
 * Callers own their own policy (dev sink file, production-only guard, chunking,
 * throw vs. return); this only sends.
 */

export type MailAttachment = { filename: string; content: Buffer };

export type Mail = {
  /**
   * The notification service sends a separate copy to each `to` address, so
   * put one address here and everyone else in `cc` when recipients should see
   * each other and reply-all.
   */
  to: string[];
  cc?: string[];
  subject: string;
  html: string;
  /** Plain-text part. Resend sends it; the notification service has no field for it. */
  text?: string;
  attachments?: MailAttachment[];
};

/** `rateLimited` is set when the provider answered 429, so callers can back off and retry. */
export type MailResult = { ok: boolean; id?: string; error?: string; rateLimited?: boolean };

/** Prefix of every missing-configuration error, so routes can answer 503 instead of 502. */
export const EMAIL_NOT_CONFIGURED = "Email is not configured";

export function isEmailNotConfigured(message: string): boolean {
  return message.startsWith(EMAIL_NOT_CONFIGURED);
}

const DEFAULT_SERVICE_URL = "https://notification-prod.salescode.ai/api/notifications/send";
const TIMEOUT_MS = 15_000;

export async function sendMail(mail: Mail): Promise<MailResult> {
  if (mail.to.length === 0) return { ok: false, error: "No recipients" };
  return process.env.EMAIL_PROVIDER === "resend" ? sendViaResend(mail) : sendViaNotificationService(mail);
}

/**
 * POST /api/notifications/send. A 2xx only means the service accepted the
 * request — it answers 200 even when it later fails to deliver (a malformed
 * attachment was dropped silently in testing), so there is no delivery signal
 * to report beyond acceptance. The returned requestId is the handle for asking
 * the notification team about a specific send.
 *
 * The service ignores a custom `from` and always sends as noreply@salescode.ai.
 */
async function sendViaNotificationService(mail: Mail): Promise<MailResult> {
  const token = process.env.NOTIFICATION_SERVICE_TOKEN;
  if (!token) return { ok: false, error: `${EMAIL_NOT_CONFIGURED} (NOTIFICATION_SERVICE_TOKEN missing)` };
  const url = process.env.NOTIFICATION_SERVICE_URL || DEFAULT_SERVICE_URL;

  const body = {
    recipients: mail.to,
    notificationChannelType: "EMAIL",
    messagePayload: {
      type: "EMAIL",
      subject: mail.subject,
      body: mail.html,
      // One message with these on Cc (supported by the service's EmailPayload).
      ...(mail.cc?.length ? { cc: mail.cc } : {}),
      ...(mail.attachments?.length
        ? {
            // The service's key is `fileName`; `filename` is silently dropped.
            attachments: mail.attachments.map((a) => ({
              fileName: a.filename,
              content: a.content.toString("base64"),
            })),
          }
        : {}),
    },
  };

  try {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: token.startsWith("Bearer ") ? token : `Bearer ${token}`,
        env: process.env.NOTIFICATION_SERVICE_ENV || "prod",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) {
      const detail = (await res.text().catch(() => "")).slice(0, 300);
      return {
        ok: false,
        error: `Notification service answered ${res.status}${detail ? `: ${detail}` : ""}`,
        ...(res.status === 429 ? { rateLimited: true } : {}),
      };
    }
    const data = (await res.json().catch(() => null)) as { requestId?: unknown } | null;
    return { ok: true, id: typeof data?.requestId === "string" ? data.requestId : undefined };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

async function sendViaResend(mail: Mail): Promise<MailResult> {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) return { ok: false, error: `${EMAIL_NOT_CONFIGURED} (RESEND_API_KEY missing)` };
  try {
    const { Resend } = await import("resend");
    const { data, error } = await new Resend(apiKey).emails.send({
      from: process.env.EMAIL_FROM ?? "Flux <noreply@example.com>",
      to: mail.to,
      ...(mail.cc?.length ? { cc: mail.cc } : {}),
      subject: mail.subject,
      html: mail.html,
      ...(mail.text ? { text: mail.text } : {}),
      ...(mail.attachments?.length ? { attachments: mail.attachments } : {}),
    });
    if (error) {
      const rateLimited = error.statusCode === 429 || error.name === "rate_limit_exceeded";
      return { ok: false, error: error.message, ...(rateLimited ? { rateLimited: true } : {}) };
    }
    return { ok: true, id: data?.id };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}
