/**
 * Release notes of a movement: generate, list, edit (a new revision), download, delete.
 *
 * A DOCUMENT is made from one selection of the movement's Jiras; its REVISIONS are the copies: 1 is written by Flux, 2+ are saved by a person
 * (the highest is the final copy; every earlier one stays downloadable). The .docx files are in the object store, the content and the keys in
 * the database. Writing order is file first, rows second, and a failed row write removes the file again, so a failure leaves nothing behind.
 */
import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { deliveries, deliveryReleaseNoteDeletions, deliveryReleaseNoteRevisions, deliveryReleaseNotes } from "@/lib/db/schema";
import { DOCX_CONTENT_TYPE, getStore, StorageNotConfiguredError, type BlobStore } from "@/lib/storage";
import { loadMovement, type Executor } from "@/lib/movement/service/core";
import { MovementError, type MovementActor } from "@/lib/movement/service/types";
import { collectForMovement, movementJiras, type Collected, type CollectDeps, type MovementJira } from "./collect";
import { buildReleaseNotesDocx } from "./docx";
import { generateContent, type GenerateDeps } from "./generate";
import { cleanText, normalizeContent, releaseNotesFileName, RELEASE_NOTES_LIMITS, type ReleaseNotesContent } from "./model";

export interface ReleaseNoteRevisionView {
  rev: number;
  kind: "generated" | "edited";
  createdAt: string;
  createdByName: string | null;
  fileName: string;
  sizeBytes: number;
}

export interface ReleaseNoteView {
  id: string;
  label: string;
  releaseDate: string;
  jiraKeys: string[];
  createdAt: string;
  createdByName: string | null;
  currentRevision: number;
  /** Newest first. */
  revisions: ReleaseNoteRevisionView[];
}

export interface ReleaseNotesDeps {
  /** The database (transactions are used); tests pass the dev database. */
  ex?: typeof db;
  store?: BlobStore;
  collect?: CollectDeps;
  generate?: GenerateDeps;
  now?: () => Date;
  /** Tests: replaces the collector. */
  collected?: (deliveryId: string, movementId: string, keys: readonly string[]) => Promise<Collected>;
}

const iso = (d: Date | null | undefined): string => (d ? d.toISOString() : "");
const asDate = (v: unknown): string => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v ?? "").slice(0, 10));

function requireManager(actor: MovementActor): void {
  if (!actor.isManager) throw new MovementError(403, "Only a delivery manager can do this", "forbidden");
}

export const releaseNoteKey = (deliveryId: string, noteId: string, rev: number): string => `release-notes/${deliveryId}/${noteId}-r${rev}.docx`;

function storeOf(deps: ReleaseNotesDeps): BlobStore {
  try {
    return deps.store ?? getStore();
  } catch (err) {
    if (err instanceof StorageNotConfiguredError) throw new MovementError(503, "File storage is not configured on this server", "storage_unavailable");
    throw err;
  }
}

async function putFile(store: BlobStore, key: string, body: Buffer): Promise<void> {
  if (body.length > RELEASE_NOTES_LIMITS.maxFileBytes) throw new MovementError(413, "The release notes file is too large", "too_large");
  try {
    await store.put(key, body, DOCX_CONTENT_TYPE);
  } catch (err) {
    if (err instanceof StorageNotConfiguredError) throw new MovementError(503, "File storage is not configured on this server", "storage_unavailable");
    console.error("[release-notes] storing the file failed:", err instanceof Error ? err.message.slice(0, 200) : "error");
    throw new MovementError(503, "The file could not be stored; try again", "storage_unavailable");
  }
}

async function removeFile(store: BlobStore, key: string): Promise<boolean> {
  try {
    await store.delete(key);
    return true;
  } catch {
    return false;
  }
}

type RevRow = typeof deliveryReleaseNoteRevisions.$inferSelect;
const toRevView = (r: Pick<RevRow, "rev" | "kind" | "createdAt" | "createdByName" | "fileName" | "sizeBytes">): ReleaseNoteRevisionView => ({
  rev: r.rev,
  kind: r.kind === "edited" ? "edited" : "generated",
  createdAt: iso(r.createdAt),
  createdByName: r.createdByName,
  fileName: r.fileName,
  sizeBytes: r.sizeBytes,
});

async function viewsFor(ex: Executor, notes: Array<typeof deliveryReleaseNotes.$inferSelect>): Promise<ReleaseNoteView[]> {
  if (notes.length === 0) return [];
  const revs = await ex
    .select({
      noteId: deliveryReleaseNoteRevisions.releaseNoteId,
      rev: deliveryReleaseNoteRevisions.rev,
      kind: deliveryReleaseNoteRevisions.kind,
      createdAt: deliveryReleaseNoteRevisions.createdAt,
      createdByName: deliveryReleaseNoteRevisions.createdByName,
      fileName: deliveryReleaseNoteRevisions.fileName,
      sizeBytes: deliveryReleaseNoteRevisions.sizeBytes,
    })
    .from(deliveryReleaseNoteRevisions)
    .where(inArray(deliveryReleaseNoteRevisions.releaseNoteId, notes.map((n) => n.id)))
    .orderBy(desc(deliveryReleaseNoteRevisions.rev));
  return notes.map((n) => ({
    id: n.id,
    label: n.label,
    releaseDate: asDate(n.releaseDate),
    jiraKeys: n.jiraKeys,
    createdAt: iso(n.createdAt),
    createdByName: n.createdByName,
    currentRevision: n.currentRevision,
    revisions: revs.filter((r) => r.noteId === n.id).map(toRevView),
  }));
}

/** The documents of a movement, newest first (with their revisions), and the movement's Jiras (the approved ones flagged) a new document can be made from. */
export async function listReleaseNotes(deliveryId: string, movementId: string, deps: ReleaseNotesDeps = {}): Promise<{ notes: ReleaseNoteView[]; jiras: Array<Pick<MovementJira, "key" | "summary" | "approved" | "note">> }> {
  const ex = deps.ex ?? db;
  await loadMovement(ex, deliveryId, movementId);
  const notes = await ex
    .select()
    .from(deliveryReleaseNotes)
    .where(and(eq(deliveryReleaseNotes.deliveryId, deliveryId), eq(deliveryReleaseNotes.movementId, movementId)))
    .orderBy(desc(deliveryReleaseNotes.createdAt));
  const jiras = (await movementJiras(deliveryId, movementId, ex)).map((j) => ({ key: j.key, summary: j.summary, approved: j.approved, note: j.note }));
  return { notes: await viewsFor(ex, notes), jiras };
}

async function loadNote(ex: Executor, deliveryId: string, movementId: string, noteId: string, lock = false) {
  await loadMovement(ex, deliveryId, movementId);
  const q = ex
    .select()
    .from(deliveryReleaseNotes)
    .where(and(eq(deliveryReleaseNotes.id, noteId), eq(deliveryReleaseNotes.deliveryId, deliveryId), eq(deliveryReleaseNotes.movementId, movementId)));
  const [note] = lock ? await q.for("update") : await q;
  if (!note) throw new MovementError(404, "Release notes not found", "not_found");
  return note;
}

/** One document with its revisions and the content of one revision (default: the final copy). */
export async function getReleaseNote(deliveryId: string, movementId: string, noteId: string, rev: number | null, deps: ReleaseNotesDeps = {}): Promise<{ note: ReleaseNoteView; revision: ReleaseNoteRevisionView; content: ReleaseNotesContent }> {
  const ex = deps.ex ?? db;
  const note = await loadNote(ex, deliveryId, movementId, noteId);
  const want = rev ?? note.currentRevision;
  const [row] = await ex
    .select()
    .from(deliveryReleaseNoteRevisions)
    .where(and(eq(deliveryReleaseNoteRevisions.releaseNoteId, noteId), eq(deliveryReleaseNoteRevisions.rev, want)));
  if (!row) throw new MovementError(404, "That version does not exist", "not_found");
  const [view] = await viewsFor(ex, [note]);
  return { note: view, revision: toRevView(row), content: row.content };
}

/** The stored file of a revision (default: the final copy), for the download route. */
export async function getReleaseNoteFile(deliveryId: string, movementId: string, noteId: string, rev: number | null, deps: ReleaseNotesDeps = {}): Promise<{ key: string; fileName: string }> {
  const ex = deps.ex ?? db;
  const note = await loadNote(ex, deliveryId, movementId, noteId);
  const [row] = await ex
    .select({ key: deliveryReleaseNoteRevisions.fileKey, fileName: deliveryReleaseNoteRevisions.fileName })
    .from(deliveryReleaseNoteRevisions)
    .where(and(eq(deliveryReleaseNoteRevisions.releaseNoteId, noteId), eq(deliveryReleaseNoteRevisions.rev, rev ?? note.currentRevision)));
  if (!row) throw new MovementError(404, "That version does not exist", "not_found");
  return row;
}

const defaultLabel = (releaseDate: string): string => `Release notes ${releaseDate}`;

/** Generate a new document from the chosen Jiras: everything is written by Flux, the file is stored, the link is the download route. */
export async function createReleaseNote(
  deliveryId: string,
  movementId: string,
  input: { keys: readonly string[]; label?: unknown },
  actor: MovementActor,
  deps: ReleaseNotesDeps = {}
): Promise<{ note: ReleaseNoteView; /** Shown to the user when the AI wording was not used for everything. */ notice?: string }> {
  requireManager(actor);
  const ex = deps.ex ?? db;
  const now = deps.now?.() ?? new Date();
  await loadMovement(ex, deliveryId, movementId);

  const [{ n }] = await ex
    .select({ n: sql<number>`count(*)::int` })
    .from(deliveryReleaseNotes)
    .where(and(eq(deliveryReleaseNotes.deliveryId, deliveryId), eq(deliveryReleaseNotes.movementId, movementId)));
  if (n >= RELEASE_NOTES_LIMITS.maxDocsPerMovement) {
    throw new MovementError(409, `This movement already has ${RELEASE_NOTES_LIMITS.maxDocsPerMovement} release notes; delete one first`, "limit");
  }

  const collected = deps.collected ? await deps.collected(deliveryId, movementId, input.keys) : await collectForMovement(deliveryId, movementId, input.keys, { ex, ...deps.collect });
  const generated = await generateContent(collected, deps.generate);
  if (generated.note) console.info(`[release-notes] ${movementId}: ${generated.note}`);
  const notice = generated.note;
  const checked = normalizeContent(generated.content);
  if (!checked.ok) throw new MovementError(422, `The release notes could not be written: ${checked.error}`, "invalid_content");
  const content = checked.content;

  const store = storeOf(deps);
  const noteId = randomUUID();
  const file = await buildReleaseNotesDocx(content, { now });
  const fileName = releaseNotesFileName(content.coverTitle, content.releaseDate, 1);
  const key = releaseNoteKey(deliveryId, noteId, 1);
  await putFile(store, key, file);
  const label = cleanText(input.label, RELEASE_NOTES_LIMITS.labelMax) || defaultLabel(content.releaseDate);
  try {
    await ex.transaction(async (tx) => {
      // Parallel requests for one movement are counted one after the other, so the limit holds.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${movementId}))`);
      const [{ n: now_ }] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(deliveryReleaseNotes)
        .where(and(eq(deliveryReleaseNotes.deliveryId, deliveryId), eq(deliveryReleaseNotes.movementId, movementId)));
      if (now_ >= RELEASE_NOTES_LIMITS.maxDocsPerMovement) throw new MovementError(409, `This movement already has ${RELEASE_NOTES_LIMITS.maxDocsPerMovement} release notes; delete one first`, "limit");
      await tx.insert(deliveryReleaseNotes).values({
        id: noteId,
        deliveryId,
        movementId,
        label,
        releaseDate: content.releaseDate,
        jiraKeys: collected.jiras.map((j) => j.key),
        createdBy: actor.id,
        createdByName: actor.name,
        currentRevision: 1,
      });
      await tx.insert(deliveryReleaseNoteRevisions).values({ releaseNoteId: noteId, rev: 1, kind: "generated", content, fileKey: key, fileName, sizeBytes: file.length, createdBy: actor.id, createdByName: actor.name });
    });
  } catch (err) {
    await removeFile(store, key);
    throw err;
  }
  const [note] = await ex.select().from(deliveryReleaseNotes).where(eq(deliveryReleaseNotes.id, noteId));
  return { note: (await viewsFor(ex, [note]))[0], ...(notice ? { notice } : {}) };
}

/** Save an edited copy: the next revision of the document (the earlier ones stay). */
export async function saveReleaseNoteEdit(deliveryId: string, movementId: string, noteId: string, contentInput: unknown, baseRev: unknown, actor: MovementActor, deps: ReleaseNotesDeps = {}): Promise<ReleaseNoteView> {
  requireManager(actor);
  if (typeof baseRev !== "number" || !Number.isInteger(baseRev) || baseRev < 1) throw new MovementError(400, "baseRev must be the version number the edit started from", "bad_request");
  const ex = deps.ex ?? db;
  const now = deps.now?.() ?? new Date();
  const checked = normalizeContent(contentInput);
  if (!checked.ok) throw new MovementError(400, checked.error, "bad_request");
  const content = checked.content;
  const store = storeOf(deps);

  let stored: { key: string } | null = null;
  try {
    await ex.transaction(async (tx) => {
      const note = await loadNote(tx, deliveryId, movementId, noteId, true);
      // Somebody saved a newer version while this editor was open: do not replace their work with a copy built from an older one.
      if (note.currentRevision !== baseRev) {
        throw new MovementError(409, `Someone saved version ${note.currentRevision} while you were editing version ${baseRev}. Open Edit again to start from the latest.`, "stale_revision", { currentRevision: note.currentRevision });
      }
      if (note.currentRevision >= RELEASE_NOTES_LIMITS.maxRevisions) {
        throw new MovementError(409, `A document keeps at most ${RELEASE_NOTES_LIMITS.maxRevisions} versions; delete the document or start a new one`, "limit");
      }
      const rev = note.currentRevision + 1;
      const file = await buildReleaseNotesDocx(content, { now });
      const key = releaseNoteKey(deliveryId, noteId, rev);
      await putFile(store, key, file);
      stored = { key };
      await tx.insert(deliveryReleaseNoteRevisions).values({
        releaseNoteId: noteId,
        rev,
        kind: "edited",
        content,
        fileKey: key,
        fileName: releaseNotesFileName(content.coverTitle, content.releaseDate, rev),
        sizeBytes: file.length,
        createdBy: actor.id,
        createdByName: actor.name,
      });
      // A name that is still the default ("Release notes <date>") follows the date; a name a person chose stays.
      const label = note.label === defaultLabel(asDate(note.releaseDate)) ? defaultLabel(content.releaseDate) : note.label;
      await tx.update(deliveryReleaseNotes).set({ currentRevision: rev, releaseDate: content.releaseDate, label }).where(eq(deliveryReleaseNotes.id, noteId));
    });
  } catch (err) {
    if (stored) await removeFile(store, (stored as { key: string }).key);
    throw err;
  }
  const [note] = await ex.select().from(deliveryReleaseNotes).where(eq(deliveryReleaseNotes.id, noteId));
  return (await viewsFor(ex, [note]))[0];
}

export interface DeleteOutcome {
  revisions: number;
  files: number;
  /** Files that could not be removed from the store (their keys are in the audit row). */
  failedFiles: number;
}

/**
 * Delete a document: the audit row (who, when, how many; the file keys as "still to remove") and the rows go in one transaction, then the files
 * are removed and the keys that are gone are taken off the audit row. A key left there is a file to remove by hand.
 */
async function deleteNote(ex: typeof db, store: BlobStore, noteId: string, by: { id: string | null; name: string | null }): Promise<DeleteOutcome | null> {
  const auditId = randomUUID();
  // The note row is locked first, so a save in progress finishes (its file is then in the list) and a second delete finds nothing.
  const done = await ex.transaction(async (tx) => {
    const [note] = await tx.select().from(deliveryReleaseNotes).where(eq(deliveryReleaseNotes.id, noteId)).for("update");
    if (!note) return null;
    const revs = await tx
      .select({ key: deliveryReleaseNoteRevisions.fileKey })
      .from(deliveryReleaseNoteRevisions)
      .where(eq(deliveryReleaseNoteRevisions.releaseNoteId, noteId))
      .orderBy(asc(deliveryReleaseNoteRevisions.rev));
    const keys = revs.map((r) => r.key);
    await tx.insert(deliveryReleaseNoteDeletions).values({
      id: auditId,
      deliveryId: note.deliveryId,
      movementId: note.movementId,
      label: note.label,
      deletedBy: by.id,
      deletedByName: by.name,
      revisions: keys.length,
      files: keys.length,
      failedKeys: keys,
    });
    await tx.delete(deliveryReleaseNotes).where(eq(deliveryReleaseNotes.id, noteId));
    return keys;
  });
  if (!done) return null;
  const failed: string[] = [];
  for (const k of done) if (!(await removeFile(store, k))) failed.push(k);
  if (failed.length !== done.length) await ex.update(deliveryReleaseNoteDeletions).set({ failedKeys: failed }).where(eq(deliveryReleaseNoteDeletions.id, auditId));
  return { revisions: done.length, files: done.length - failed.length, failedFiles: failed.length };
}

export async function deleteReleaseNote(deliveryId: string, movementId: string, noteId: string, actor: MovementActor, deps: ReleaseNotesDeps = {}): Promise<DeleteOutcome> {
  requireManager(actor);
  const ex = deps.ex ?? db;
  await loadNote(ex, deliveryId, movementId, noteId);
  const out = await deleteNote(ex, storeOf(deps), noteId, { id: actor.id, name: actor.name });
  if (!out) throw new MovementError(404, "Release notes not found", "not_found");
  return out;
}

/**
 * For the scheduled run: documents of deliveries that were deleted (soft delete) are removed with their files, at most `limit` per run.
 * Never throws; returns how many documents went.
 */
export async function cleanupDeletedDeliveries(limit = 10, deps: ReleaseNotesDeps = {}, only?: readonly string[]): Promise<number> {
  const ex = deps.ex ?? db;
  try {
    const stale = await ex
      .select({ note: deliveryReleaseNotes })
      .from(deliveryReleaseNotes)
      .innerJoin(deliveries, eq(deliveries.id, deliveryReleaseNotes.deliveryId))
      .where(only ? and(isNotNull(deliveries.deletedAt), inArray(deliveries.id, [...only])) : isNotNull(deliveries.deletedAt))
      .limit(limit);
    if (stale.length === 0) return 0;
    const store = storeOf(deps);
    let n = 0;
    for (const { note } of stale) {
      if (await deleteNote(ex, store, note.id, { id: null, name: "Flux (delivery deleted)" })) n++;
    }
    return n;
  } catch (err) {
    console.error("[release-notes] cleanup failed:", err instanceof Error ? err.message.slice(0, 200) : "error");
    return 0;
  }
}
