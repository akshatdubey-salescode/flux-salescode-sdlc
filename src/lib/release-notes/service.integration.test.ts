/**
 * Release-notes service against the dev database with an in-memory file store and no AI / no Jira.
 * Opt-in like the movement integration tests: MOVEMENT_DB_TESTS=1 ./node_modules/.bin/tsx --env-file=.env.local --test <this file>
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import JSZip from "jszip";
import type { BlobStore } from "@/lib/storage";
import type { MovementActor } from "@/lib/movement/service/types";

const RUN = process.env.MOVEMENT_DB_TESTS === "1";
const suite = RUN ? describe : describe.skip;
const TAG = `RNTEST-${randomUUID().slice(0, 8)}`;
const E1 = "dev+tctest@salescode.ai";
const actor = (flags: Partial<Pick<MovementActor, "isManager" | "isAdmin">> = {}): MovementActor => ({ id: E1, email: E1, name: "Dev", isManager: false, isAdmin: false, ...flags });
const manager = actor({ isManager: true });
const plain = actor();

const adf = (text: string) => JSON.stringify({ type: "doc", version: 1, content: [{ type: "paragraph", content: [{ type: "text", text }] }] });

function memoryStore() {
  const files = new Map<string, Buffer>();
  const log = { failDelete: new Set<string>(), beforePut: null as null | (() => Promise<void>) };
  const store: BlobStore = {
    async put(key, body) {
      files.set(key, body);
      if (log.beforePut) await log.beforePut();
    },
    async get(key) {
      const b = files.get(key);
      if (!b) throw new Error("missing");
      return b;
    },
    async delete(key) {
      if (log.failDelete.has(key)) throw new Error("denied");
      files.delete(key);
    },
    async download(key) {
      return { kind: "bytes", body: files.get(key) ?? Buffer.alloc(0) };
    },
  };
  return { store, files, log };
}

suite("release notes service (dev DB, memory store)", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let D: any, S: any, O: any, R: typeof import("./service");
  const ids = { project: "", delivery: "", movement: "", issues: new Map<string, string>(), extraDeliveries: [] as string[], user: false };
  const deps = (m: ReturnType<typeof memoryStore>) => ({ store: m.store, generate: { cfg: null }, collect: { source: async () => ({ searchByJql: async () => ({ issues: [] }), fetchIssueComments: async () => ({ startAt: 0, total: 0, comments: [] }) }) } });

  before(async () => {
    D = await import("@/lib/db");
    S = await import("@/lib/db/schema");
    O = await import("drizzle-orm");
    R = await import("./service");
    const r = await D.db.insert(S.users).values({ id: E1, email: E1, role: "USER" }).onConflictDoNothing().returning({ id: S.users.id });
    ids.user = r.length > 0;
    const [p] = await D.db.insert(S.jiraProjects).values({ name: `${TAG} Retail`, jiraBaseUrl: `https://${TAG.toLowerCase()}.invalid`, jiraProjectKey: "RNT", jiraEmail: "x@example.com", jiraApiToken: "not-a-real-token", webhookSecret: TAG, createdBy: E1 }).returning({ id: S.jiraProjects.id });
    ids.project = p.id;
    const mk = async (key: string, summary: string, description: string | null, labels: string[] = []) => {
      const [i] = await D.db.insert(S.jiraIssues).values({ projectId: p.id, jiraId: `${TAG}-${key}`, jiraKey: key, summary, description, status: "Done", issueType: "Story", labels }).returning({ id: S.jiraIssues.id });
      ids.issues.set(key, i.id);
    };
    await mk("RNT-1", "Bulk order upload", adf("Customers can upload many orders in one file. Errors are listed per line."), ["orders"]);
    await mk("RNT-2", "Account locking", adf("Lock an account after repeated failed logins."), ["security"]);
    await mk("RNT-3", "Blocked one", null);
    const [d] = await D.db.insert(S.deliveries).values({ projectId: p.id, name: `${TAG} delivery`, deliveryDate: "2030-01-15", createdBy: E1 }).returning({ id: S.deliveries.id });
    ids.delivery = d.id;
    const [m] = await D.db.insert(S.deliveryMovements).values({ deliveryId: d.id, environment: "prod", createdBy: E1 }).returning({ id: S.deliveryMovements.id });
    ids.movement = m.id;
    await D.db.insert(S.deliveryMovementItems).values([
      { movementId: m.id, issueId: ids.issues.get("RNT-1"), included: true, readiness: "ready" },
      { movementId: m.id, issueId: ids.issues.get("RNT-2"), included: true, readiness: "ready" },
      { movementId: m.id, issueId: ids.issues.get("RNT-3"), included: true, readiness: "blocked" },
    ]);
  });

  after(async () => {
    if (!D) return;
    try {
      await D.db.delete(S.deliveryReleaseNoteDeletions).where(O.inArray(S.deliveryReleaseNoteDeletions.deliveryId, [ids.delivery, ...ids.extraDeliveries]));
      if (ids.project) await D.db.delete(S.jiraProjects).where(O.eq(S.jiraProjects.id, ids.project)); // cascades issues, deliveries, movements, release notes
      if (ids.user) await D.db.delete(S.users).where(O.eq(S.users.id, E1));
    } finally {
      await D.pool?.end?.().catch?.(() => {});
    }
  });

  const expectStatus = async (fn: () => Promise<unknown>, status: number) => {
    await assert.rejects(fn, (e: unknown) => (e as { status?: number }).status === status, `expected HTTP ${status}`);
  };

  it("generates a document: every Jira of the movement is offered (approved ones flagged) and any can be used; one file, content from the Jira text, the Jiras recorded; only managers; only Jiras of the movement", async () => {
    const m = memoryStore();
    assert.deepEqual((await R.listReleaseNotes(ids.delivery, ids.movement, deps(m))).jiras.map((j) => [j.key, j.approved, j.note]), [["RNT-1", true, ""], ["RNT-2", true, ""], ["RNT-3", false, "no deployment record"]], "every Jira of the movement; the approved ones are flagged");
    await expectStatus(() => R.createReleaseNote(ids.delivery, ids.movement, { keys: ["RNT-1"] }, plain, deps(m)), 403);
    await expectStatus(() => R.createReleaseNote(ids.delivery, ids.movement, { keys: [] }, manager, deps(m)), 400);
    await expectStatus(() => R.createReleaseNote(ids.delivery, ids.movement, { keys: ["NOPE-9"] }, manager, deps(m)), 400);
    assert.equal(m.files.size, 0, "a refused request stores nothing");
    // a Jira that is not approved (blocked: no deployment record) can still be put in a document when it is selected
    const other = await R.createReleaseNote(ids.delivery, ids.movement, { keys: ["RNT-3"] }, manager, deps(m));
    assert.deepEqual(other.note.jiraKeys, ["RNT-3"]);
    await R.deleteReleaseNote(ids.delivery, ids.movement, other.note.id, manager, deps(m));

    const { note } = await R.createReleaseNote(ids.delivery, ids.movement, { keys: ["RNT-1", "RNT-2"] }, manager, deps(m));
    assert.deepEqual([note.jiraKeys, note.currentRevision, note.revisions.map((r) => [r.rev, r.kind])], [["RNT-1", "RNT-2"], 1, [[1, "generated"]]]);
    assert.equal(m.files.size, 1);
    const got = await R.getReleaseNote(ids.delivery, ids.movement, note.id, null, deps(m));
    assert.equal(got.content.coverTitle, `${TAG} Retail`);
    assert.equal(got.content.releaseDate, "2030-01-15");
    assert.equal(got.content.features[0].description, "Customers can upload many orders in one file. Errors are listed per line.");
    const file = await R.getReleaseNoteFile(ids.delivery, ids.movement, note.id, null, deps(m));
    const zip = await JSZip.loadAsync(m.files.get(file.key)!);
    assert.ok((await zip.file("word/document.xml")!.async("string")).includes("Bulk order upload:"));
  });

  it("a different selection is a new document; the first stays downloadable; an edit adds version 2 and version 1 stays", async () => {
    const m = memoryStore();
    const { note: a } = await R.createReleaseNote(ids.delivery, ids.movement, { keys: ["RNT-1", "RNT-2"], label: "First" }, manager, deps(m));
    const { note: b } = await R.createReleaseNote(ids.delivery, ids.movement, { keys: ["RNT-2"] }, manager, deps(m));
    assert.equal(m.files.size, 2);
    const list = await R.listReleaseNotes(ids.delivery, ids.movement, deps(m));
    assert.ok(list.notes.some((n) => n.id === a.id && n.label === "First") && list.notes.some((n) => n.id === b.id && n.label.startsWith("Release notes ")));

    const original = (await R.getReleaseNote(ids.delivery, ids.movement, a.id, null, deps(m))).content;
    const edited = { ...original, overview: ["Edited overview paragraph one.", "Edited paragraph two."], features: [{ ...original.features[0], description: "Edited by a person." }] };
    await expectStatus(() => R.saveReleaseNoteEdit(ids.delivery, ids.movement, a.id, edited, 1, plain, deps(m)), 403);
    await expectStatus(() => R.saveReleaseNoteEdit(ids.delivery, ids.movement, a.id, { ...edited, releaseDate: "nope" }, 1, manager, deps(m)), 400);
    assert.equal(m.files.size, 2, "a refused edit stores nothing");
    const after = await R.saveReleaseNoteEdit(ids.delivery, ids.movement, a.id, edited, 1, manager, deps(m));
    assert.deepEqual([after.currentRevision, after.revisions.map((r) => [r.rev, r.kind])], [2, [[2, "edited"], [1, "generated"]]]);
    assert.equal(m.files.size, 3);
    assert.equal((await R.getReleaseNote(ids.delivery, ids.movement, a.id, null, deps(m))).content.features[0].description, "Edited by a person.", "the final copy is the edit");
    assert.equal((await R.getReleaseNote(ids.delivery, ids.movement, a.id, 1, deps(m))).content.features[0].description, original.features[0].description, "version 1 is unchanged");
    const f1 = await R.getReleaseNoteFile(ids.delivery, ids.movement, a.id, 1, deps(m));
    const f2 = await R.getReleaseNoteFile(ids.delivery, ids.movement, a.id, null, deps(m));
    assert.notEqual(f1.key, f2.key);
    assert.ok(m.files.has(f1.key) && m.files.has(f2.key));
    await expectStatus(() => R.getReleaseNote(ids.delivery, ids.movement, a.id, 9, deps(m)), 404);
    await expectStatus(() => R.getReleaseNote(ids.delivery, randomUUID(), a.id, null, deps(m)), 404);
    // a new release date moves the default name with it; a name a person chose stays
    const cb = (await R.getReleaseNote(ids.delivery, ids.movement, b.id, null, deps(m))).content;
    await R.saveReleaseNoteEdit(ids.delivery, ids.movement, b.id, { ...cb, releaseDate: "2031-12-25" }, 1, manager, deps(m));
    await R.saveReleaseNoteEdit(ids.delivery, ids.movement, a.id, { ...edited, releaseDate: "2031-12-25" }, 2, manager, deps(m));
    const labels = new Map((await R.listReleaseNotes(ids.delivery, ids.movement, deps(m))).notes.map((n) => [n.id, n.label]));
    assert.deepEqual([labels.get(b.id), labels.get(a.id)], ["Release notes 2031-12-25", "First"]);
  });

  it("an edit must start from the current version: a stale one is refused (409) and nothing is stored; baseRev is required", async () => {
    const m = memoryStore();
    const { note } = await R.createReleaseNote(ids.delivery, ids.movement, { keys: ["RNT-1"] }, manager, deps(m));
    const c1 = (await R.getReleaseNote(ids.delivery, ids.movement, note.id, null, deps(m))).content;
    const a = await R.saveReleaseNoteEdit(ids.delivery, ids.movement, note.id, { ...c1, companyName: "Editor A" }, 1, manager, deps(m));
    assert.equal(a.currentRevision, 2);
    const filesBefore = m.files.size;
    await assert.rejects(
      () => R.saveReleaseNoteEdit(ids.delivery, ids.movement, note.id, { ...c1, companyName: "Editor B (opened version 1)" }, 1, manager, deps(m)),
      (e: unknown) => (e as { status?: number; code?: string; extra?: { currentRevision?: number } }).status === 409 && (e as { code?: string }).code === "stale_revision" && (e as { extra?: { currentRevision?: number } }).extra?.currentRevision === 2
    );
    await expectStatus(() => R.saveReleaseNoteEdit(ids.delivery, ids.movement, note.id, c1, undefined, manager, deps(m)), 400);
    assert.equal(m.files.size, filesBefore, "a refused edit stores nothing");
    assert.equal((await R.getReleaseNote(ids.delivery, ids.movement, note.id, null, deps(m))).content.companyName, "Editor A", "the first editor's work is the final copy");
    const b = await R.saveReleaseNoteEdit(ids.delivery, ids.movement, note.id, { ...c1, companyName: "Editor B (from version 2)" }, 2, manager, deps(m));
    assert.equal(b.currentRevision, 3);
  });

  it("a database failure after the file was stored removes the file again", async () => {
    const m = memoryStore();
    // a second movement that is deleted while its file is being stored: the rows can then not be written
    const [d2] = await D.db.insert(S.deliveries).values({ projectId: ids.project, name: `${TAG} d2`, deliveryDate: "2030-02-01", createdBy: E1 }).returning({ id: S.deliveries.id });
    ids.extraDeliveries.push(d2.id);
    const [m2] = await D.db.insert(S.deliveryMovements).values({ deliveryId: d2.id, environment: "demo", createdBy: E1 }).returning({ id: S.deliveryMovements.id });
    await D.db.insert(S.deliveryMovementItems).values({ movementId: m2.id, issueId: ids.issues.get("RNT-1"), included: true, readiness: "ready" });
    m.log.beforePut = async () => {
      await D.db.delete(S.deliveryMovements).where(O.eq(S.deliveryMovements.id, m2.id));
    };
    await assert.rejects(() => R.createReleaseNote(d2.id, m2.id, { keys: ["RNT-1"] }, manager, deps(m)));
    assert.equal(m.files.size, 0, "no stray file");
  });

  it("delete removes every version's file and the rows, leaves one audit row; a file that cannot be removed stays on the audit row", async () => {
    const m = memoryStore();
    const { note: n } = await R.createReleaseNote(ids.delivery, ids.movement, { keys: ["RNT-1"], label: `${TAG} del` }, manager, deps(m));
    const content = (await R.getReleaseNote(ids.delivery, ids.movement, n.id, null, deps(m))).content;
    await R.saveReleaseNoteEdit(ids.delivery, ids.movement, n.id, content, 1, manager, deps(m));
    const keys = [R.releaseNoteKey(ids.delivery, n.id, 1), R.releaseNoteKey(ids.delivery, n.id, 2)];
    assert.ok(keys.every((k) => m.files.has(k)));
    await expectStatus(() => R.deleteReleaseNote(ids.delivery, ids.movement, n.id, plain, deps(m)), 403);
    m.log.failDelete.add(keys[0]);
    // two deletes at once: one removes the document, the other finds nothing
    const both = await Promise.allSettled([R.deleteReleaseNote(ids.delivery, ids.movement, n.id, manager, deps(m)), R.deleteReleaseNote(ids.delivery, ids.movement, n.id, manager, deps(m))]);
    assert.deepEqual(both.map((o) => o.status).sort(), ["fulfilled", "rejected"]);
    assert.equal(((both.find((o) => o.status === "rejected") as PromiseRejectedResult).reason as { status?: number }).status, 404);
    assert.deepEqual((both.find((o) => o.status === "fulfilled") as PromiseFulfilledResult<unknown>).value, { revisions: 2, files: 1, failedFiles: 1 });
    assert.equal(m.files.has(keys[1]), false);
    assert.equal(m.files.has(keys[0]), true, "the file that could not be removed is still there");
    const rows = await D.db.select().from(S.deliveryReleaseNotes).where(O.eq(S.deliveryReleaseNotes.id, n.id));
    const revs = await D.db.select().from(S.deliveryReleaseNoteRevisions).where(O.eq(S.deliveryReleaseNoteRevisions.releaseNoteId, n.id));
    assert.deepEqual([rows.length, revs.length], [0, 0]);
    const audits = await D.db.select().from(S.deliveryReleaseNoteDeletions).where(O.eq(S.deliveryReleaseNoteDeletions.label, `${TAG} del`));
    assert.equal(audits.length, 1, "one audit row, even for two deletes");
    assert.deepEqual([audits[0].revisions, audits[0].files, audits[0].failedKeys], [2, 2, [keys[0]]], "who/when/how many, and the key still to remove; never the content");
    await expectStatus(() => R.getReleaseNote(ids.delivery, ids.movement, n.id, null, deps(m)), 404);
  });

  it("the scheduled cleanup removes the documents of a deleted delivery with their files, and nothing else", async () => {
    const m = memoryStore();
    const { note: keep } = await R.createReleaseNote(ids.delivery, ids.movement, { keys: ["RNT-1"] }, manager, deps(m));
    const [d3] = await D.db.insert(S.deliveries).values({ projectId: ids.project, name: `${TAG} d3`, deliveryDate: "2030-03-01", createdBy: E1 }).returning({ id: S.deliveries.id });
    ids.extraDeliveries.push(d3.id);
    const [m3] = await D.db.insert(S.deliveryMovements).values({ deliveryId: d3.id, environment: "demo", createdBy: E1 }).returning({ id: S.deliveryMovements.id });
    await D.db.insert(S.deliveryMovementItems).values({ movementId: m3.id, issueId: ids.issues.get("RNT-2"), included: true, readiness: "ready" });
    const { note: gone } = await R.createReleaseNote(d3.id, m3.id, { keys: ["RNT-2"] }, manager, deps(m));
    await D.db.update(S.deliveries).set({ deletedAt: new Date() }).where(O.eq(S.deliveries.id, d3.id));
    const n = await R.cleanupDeletedDeliveries(10, deps(m), [d3.id]);
    assert.equal(n, 1, "only the deleted delivery's document, and only the delivery asked for");
    assert.equal(m.files.has(R.releaseNoteKey(d3.id, gone.id, 1)), false);
    assert.equal(m.files.has(R.releaseNoteKey(ids.delivery, keep.id, 1)), true, "a live delivery keeps its documents");
  });
});
