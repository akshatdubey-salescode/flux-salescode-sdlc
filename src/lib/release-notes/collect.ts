/**
 * What a release note is made from, read for the Jiras selected in a movement.
 *
 * Read-only: the movement and its ticks (delivery_movement_items), the Jira text Flux already synced (summary, description, labels), the
 * deployment records stored with the movement (their release rows: configs, previous data, app release...), the project name and the delivery
 * date. A Jira whose description was never synced is read once more from Jira (best effort; a failure only means a shorter description).
 */
import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { jiraIssues, jiraProjects, supportReportSettings } from "@/lib/db/schema";
import { adfToText } from "@/lib/jira/adf";
import { effectiveRecords } from "@/lib/movement/checklist/build";
import type { ReleaseRow } from "@/lib/movement/record";
import { applyEdits } from "@/lib/movement/service/edits";
import { isEffectivelyIncluded, loadEdits, loadItemRows, loadMovement, loadStoredRecords, type Executor } from "@/lib/movement/service/core";
import { sourcesByProject, type SourceInput } from "@/lib/movement/service/source";
import { MovementError } from "@/lib/movement/service/types";
import { RELEASE_NOTES_LIMITS } from "./model";

export interface CollectedJira {
  issueId: string;
  key: string;
  summary: string;
  /** Plain text of the Jira description ("" when it has none). */
  description: string;
  issueType: string;
  status: string;
  labels: string[];
  /** The release rows of the newest deployment record(s) of this Jira (empty when it has no record). */
  rows: ReleaseRow[];
}

export interface Collected {
  deliveryId: string;
  movementId: string;
  deliveryName: string;
  environment: string;
  /** yyyy-mm-dd, the delivery date. */
  releaseDate: string;
  projectName: string;
  companyName: string;
  jiras: CollectedJira[];
}

export interface CollectDeps {
  /** Reads descriptions from Jira for the issues the database has none for. Defaults to the project's Jira connection. */
  source?: SourceInput;
  ex?: Executor;
}

export interface MovementJira {
  issueId: string;
  key: string;
  summary: string;
  /** Approved for this deployment: ticked and not blocked. Only these are selected by default. */
  approved: boolean;
  /** Why a Jira is not approved ("not ticked", "no deployment record"); empty when approved. */
  note: string;
}

/** Every Jira of the movement, approved ones (ticked and not blocked) flagged, in key order. Any of them can be put in a release note. */
export async function movementJiras(deliveryId: string, movementId: string, ex: Executor = db): Promise<MovementJira[]> {
  await loadMovement(ex, deliveryId, movementId);
  const rows = await loadItemRows(ex, movementId);
  return rows
    .map((r) => {
      const approved = isEffectivelyIncluded(r);
      const note = approved ? "" : r.readiness === "blocked" ? "no deployment record" : "not ticked for this deployment";
      return { issueId: r.issueId, key: r.key, summary: r.summary, approved, note };
    })
    .sort((a, b) => a.key.localeCompare(b.key, undefined, { numeric: true }));
}

/** The Jira description as text: an ADF document is read as ADF; anything else (plain text, even text that happens to be valid JSON like "42") is taken as it is. */
export function descriptionText(raw: string | null): string {
  if (!raw) return "";
  try {
    const v = JSON.parse(raw) as unknown;
    if (v && typeof v === "object" && !Array.isArray(v) && (v as { type?: unknown }).type === "doc") return adfToText(raw);
    // Some synced descriptions are stored as a JSON-encoded string of Jira wiki text ("\"h2. Objective\\n\\nLet users ...\""): decode it.
    if (typeof v === "string") return v.trim();
    return raw.trim();
  } catch {
    return raw.trim();
  }
}

const asDate = (v: unknown): string => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v ?? "").slice(0, 10));

export async function collectForMovement(deliveryId: string, movementId: string, keys: readonly string[], deps: CollectDeps = {}): Promise<Collected> {
  const ex = deps.ex ?? db;
  const wanted = [...new Set(keys.map((k) => k.trim().toUpperCase()).filter(Boolean))];
  if (wanted.length === 0) throw new MovementError(400, "Select at least one Jira", "bad_request");
  if (wanted.length > RELEASE_NOTES_LIMITS.maxJiras) throw new MovementError(400, `At most ${RELEASE_NOTES_LIMITS.maxJiras} Jiras`, "bad_request");

  const head = await loadMovement(ex, deliveryId, movementId);
  const rows = await loadItemRows(ex, movementId);
  const inMovement = new Map(rows.map((r) => [r.key.toUpperCase(), r]));
  const notAllowed = wanted.filter((k) => !inMovement.has(k));
  if (notAllowed.length) {
    throw new MovementError(400, `Not Jiras of this movement: ${notAllowed.slice(0, 5).join(", ")}${notAllowed.length > 5 ? "..." : ""}`, "bad_request", { keys: notAllowed });
  }
  const chosen = wanted.map((k) => inMovement.get(k)!);
  const issueIds = chosen.map((r) => r.issueId);

  // Jira text Flux already has.
  const issues = await ex
    .select({ id: jiraIssues.id, summary: jiraIssues.summary, description: jiraIssues.description, issueType: jiraIssues.issueType, status: jiraIssues.status, labels: jiraIssues.labels })
    .from(jiraIssues)
    .where(inArray(jiraIssues.id, issueIds));
  const byId = new Map(issues.map((i) => [i.id, i]));

  // Deployment records stored with the movement (their release rows give the alignment points).
  const stored = await loadStoredRecords(ex, movementId, { cacheKey: head.inputsHash });
  let records = stored.state === "ok" ? stored.records : new Map();
  if (stored.state === "ok" && head.commentEditsHash) records = applyEdits(records, await loadEdits(ex, movementId));

  const [project] = await ex.select({ name: jiraProjects.name }).from(jiraProjects).where(eq(jiraProjects.id, head.projectId));
  const [support] = await ex
    .select({ clientName: supportReportSettings.clientName })
    .from(supportReportSettings)
    .where(and(eq(supportReportSettings.projectId, head.projectId)));
  const projectName = project?.name?.trim() || head.deliveryName;

  const jiras: CollectedJira[] = chosen.map((r) => {
    const i = byId.get(r.issueId);
    const recs = effectiveRecords({ key: r.key, included: true, readiness: "ready", records: records.get(r.issueId) ?? [] }).recs;
    return {
      issueId: r.issueId,
      key: r.key,
      summary: (i?.summary ?? r.summary ?? "").trim(),
      description: descriptionText(i?.description ?? null),
      issueType: i?.issueType ?? "",
      status: i?.status ?? "",
      labels: i?.labels ?? [],
      rows: recs.flatMap((x) => x.rec.facts.releaseRows ?? []),
    };
  });

  await fillMissingDescriptions(jiras, head.projectId, deps.source);

  return {
    deliveryId,
    movementId,
    deliveryName: head.deliveryName,
    environment: head.environment,
    releaseDate: asDate(head.deliveryDate),
    projectName,
    companyName: support?.clientName?.trim() || projectName,
    jiras,
  };
}

/** Best effort: one Jira search for the issues without a description. Never throws. */
async function fillMissingDescriptions(jiras: CollectedJira[], projectId: string, source?: SourceInput): Promise<void> {
  const missing = jiras.filter((j) => !j.description);
  if (missing.length === 0) return;
  try {
    const src = (await sourcesByProject([projectId], source)).get(projectId);
    if (!src) return;
    const keys = missing.map((j) => j.key).filter((k) => /^[A-Z][A-Z0-9_]*-\d+$/i.test(k));
    // Jira returns at most 100 issues a page; ask in batches of 50.
    for (let i = 0; i < keys.length; i += 50) {
      const batch = keys.slice(i, i + 50);
      const res = await src.searchByJql(`key in (${batch.join(",")})`, { fields: ["description"], maxResults: batch.length });
      const byKey = new Map(res.issues.map((x) => [x.key.toUpperCase(), x.fields.description]));
      for (const j of missing) {
        const d = byKey.get(j.key.toUpperCase());
        if (d && typeof d === "object") j.description = adfToText(JSON.stringify(d));
        else if (typeof d === "string") j.description = d;
      }
    }
  } catch {
    // The release note is still written from the summary.
  }
}
