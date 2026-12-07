import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import type { LlmResponse } from "@/lib/llm/minimax";
import { parseDeploymentRecord, type ReleaseRow } from "@/lib/movement/record";
import type { Collected, CollectedJira } from "./collect";
import { AI_CHUNK, APP_TBC, APP_UNKNOWN, appVersions, applyRelease, draftContent, generateContent, leadSentences, ruleAlignment, ruleFeature, ruleOverview, splitModule } from "./generate";
import { formatReleaseDate, NO_APP_RELEASE, normalizeContent, releaseNotesFileName, RELEASE_NOTES_LIMITS } from "./model";

const jira = (key: string, o: Partial<CollectedJira> = {}): CollectedJira => ({ issueId: `id-${key}`, key, summary: `Summary of ${key}`, description: "", issueType: "Story", status: "Done", labels: [], rows: [], ...o });
const collected = (jiras: CollectedJira[]): Collected => ({ deliveryId: "d", movementId: "m", deliveryName: "Delivery", environment: "prod", releaseDate: "2026-12-07", projectName: "Acme Retail", companyName: "Acme", jiras });
/** Release rows exactly as the record parser reads a record (the real answer words: Yes / No / Done / Not Done / Not required / unknown). */
const rec = (rows: string[]): ReleaseRow[] => {
  const body = `DEPLOYMENT-RECORD v3 | ACM-1 | union of 1 merged PRs | 2026-11-22 17:38 UTC | Claude\nsupersedes: none\n\nSTATUS   READY\nWHAT     x\n\nMERGED PRs\n  repo#1  master  abcdef1234  one | a, approved b, merged by b 2026-11-03\n\n${rows.join("\n")}\n`;
  const r = parseDeploymentRecord({ id: 1, body, created: "2026-11-22T17:38:00.000+0000" });
  assert.ok(r);
  return r.facts.releaseRows ?? [];
};
const titles = (rows: ReleaseRow[]) => ruleAlignment([jira("ACM-1", { rows })]).map((a) => a.title);

describe("plain-text rules (no AI)", () => {
  it("leadSentences: whole sentences; no links, contacts, team notes or markup; template headings and acceptance criteria dropped; user stories made plain", () => {
    assert.equal(leadSentences("Description: Allow admins to lock an account after repeated failed logins. See https://x.example/page for details. The lock lifts after a reset. Acceptance Criteria: 1. lock after 5 tries", 260), "Allow admins to lock an account after repeated failed logins. The lock lifts after a reset.");
    assert.equal(leadSentences("1. Objective Let users pick loadout numbers when they open a report.", 200), "Let users pick loadout numbers when they open a report.");
    assert.equal(leadSentences("The new screen shows the order acceptance status. Context Menu now offers quick actions.", 200), "The new screen shows the order acceptance status. Context Menu now offers quick actions.", "words like acceptance / context inside a sentence stay");
    assert.equal(leadSentences("Contact john.doe@client.example or +91 98765 43210 for access. Raised by Rahul. Orders can now be exported. TODO: confirm.", 200), "Orders can now be exported.");
    assert.equal(leadSentences("<p>Customers can <b>export</b> orders.</p>\nh2. Overview\nSee [~accountid:1] and !a.png! and [the guide|https://x.example/g].", 200), "Customers can export orders. See and and the guide.");
    assert.equal(leadSentences("Acceptance criteria: AC1 the file opens.", 200), "");
    assert.equal(leadSentences("As a distributor, I want to see where an invoice came from so that I can reconcile my bills.", 200), "Allows the distributor to see where an invoice came from so that they can reconcile their bills.");
    assert.equal(leadSentences("short", 100), "", "a fragment is not a sentence");
  });

  it("ruleFeature and the overview: title without the module prefix, plain fallback sentences, areas from module prefixes only, 'N more'", () => {
    assert.deepEqual(splitModule("Collections : Show order source"), { module: "Collections", rest: "Show order source" });
    assert.deepEqual(splitModule("Required Loadout Number Filter"), { module: "", rest: "Required Loadout Number Filter" });
    assert.deepEqual(ruleFeature(jira("A-1", { summary: "[Web] Collections : Show order source.", description: "Let distributors see where an invoice came from." })), { key: "A-1", title: "Show order source", description: "Let distributors see where an invoice came from." });
    assert.equal(ruleFeature(jira("A-2", { summary: "Order total rounding", issueType: "Bug" })).description, "Fixed: Order total rounding.");
    assert.equal(ruleFeature(jira("A-3", { summary: "Order export", description: "Order export" })).description, "Introduced: Order export.", "a description that repeats the title is replaced");
    assert.equal(ruleFeature(jira("A-4", { summary: "Fix NPE in tax calculation", issueType: "Bug" })).description, "Fix NPE in tax calculation.");
    const js = [jira("A-1", { summary: "Collections : Show order source", labels: ["hotfix", "ckcoe"] }), jira("A-2", { summary: "Claims : Approver times" }), jira("A-3", { summary: "Rounding", issueType: "Bug" }), ...[4, 5, 6, 7, 8].map((n) => jira(`A-${n}`, { summary: `Feature ${n}` }))];
    const o = ruleOverview(js, js.map(ruleFeature));
    assert.equal(o[0], "This release includes 7 enhancements and 1 fix across Claims and Collections.");
    assert.ok(!/ckcoe|hotfix/i.test(o[0]), "labels are never used");
    assert.match(o[1], /and 2 more\.$/);
  });

  it("alignment points and app versions follow the real answer words: Done counts as needed, Done: none / No / Not required do not, the two compatibility rows are checks", () => {
    const a = rec([
      " 3  App release required?                  Done: new Android and iOS build",
      " 5  Previous data fix required?            Done: backfill the old invoices once",
      "11  Configs to add or update               Not Done: flag enableX is default off in prod",
      "19  Beta app backward compatibility req.?  Done: old builds may not see the new column until they update",
    ]);
    assert.deepEqual(titles(a), ["Enabled by configuration", "App update"], "brief: only the two critical points; existing-data fixes and compatibility checks are not repeated");
    assert.equal(ruleAlignment([jira("ACM-1", { rows: a })])[0].text, '"Summary of ACM-1" is released but stays inactive until its configuration is enabled.', "customer wording; internal notes of the record are not copied");
    assert.equal(appVersions([jira("ACM-1", { rows: a })]).android, APP_TBC);

    const none = rec([" 3  App release required?  No", " 5  Previous data fix required?  Done: none", "19  Beta app backward compatibility  Done: checked with the 4.1 build, works", "21  Test old version of existing app  Not required"]);
    assert.deepEqual(titles(none), []);
    assert.equal(appVersions([jira("ACM-1", { rows: none })]).android, NO_APP_RELEASE);
    assert.equal(appVersions([jira("ACM-1")]).android, NO_APP_RELEASE, "no row: the plain default");
    assert.equal(appVersions([jira("ACM-1", { rows: rec([" 3  App release required?  unknown (mobile lead)"]) })]).android, APP_UNKNOWN, "unknown never claims 'no app release'");
    const off = rec(["11  Configs to add or update  Yes: all default off in prod"]);
    const six = Array.from({ length: 6 }, (_, i) => jira(`ACM-${i + 1}`, { summary: `Feature ${i + 1}`, rows: off }));
    assert.deepEqual(ruleAlignment(six).map((p) => [p.key, p.text]), [["ACM-1, ACM-2, ACM-3, ACM-4 +2 more", 'Released but inactive until their configuration is enabled: "Feature 1", "Feature 2", "Feature 3" and 3 more.']], "many Jiras are grouped into one point");
    for (const text of ["distributor.status.filter.enabled   default: off   prod: not set", "Yes: flag x enabled = false in prod", "Yes: setting default false until agreed"]) {
      assert.deepEqual(titles(rec([`11  Configs to add or update  ${text}`])), ["Enabled by configuration"], text);
    }
  });

  it("on a real union record (CAV-7300 fixture): an unknown app release stays 'To be confirmed' and its unknown / check rows raise nothing false", () => {
    const body = readFileSync(join(process.cwd(), "src/lib/movement/record/__fixtures__/CAV-7300-union.txt"), "utf8");
    const r = parseDeploymentRecord({ id: 1, body, created: "2026-11-21T09:30:00.000+0000" });
    assert.ok(r);
    const j = jira("CAV-7300", { rows: r.facts.releaseRows ?? [] });
    assert.equal(appVersions([j]).android, APP_UNKNOWN);
    assert.ok(!ruleAlignment([j]).some((a) => a.title === "Older app versions" || a.title === "App update"));
  });
});

describe("generateContent (the AI pass is optional and never fails the document)", () => {
  const cfg = { apiKey: "k", model: "m", baseUrl: "http://x", effort: "low" };
  const many = (n: number) => collected(Array.from({ length: n }, (_, i) => jira(`A-${i + 1}`, { summary: `Feature ${i + 1}`, description: `Lets users use feature number ${i + 1} every day.` })));
  const tool = (input: unknown): LlmResponse => ({ blocks: [{ type: "tool_use", id: "1", name: "write_release_notes", input }], stopReason: "tool_use", inputTokens: 1, outputTokens: 1, model: "m" });
  const answerFor = (req: { messages: Array<{ content: unknown }> }): LlmResponse => {
    const text = String(req.messages[0].content);
    const keys = [...text.matchAll(/"key":"(A-\d+)"/g)].map((m) => m[1]);
    return tool({ ...(text.includes('write the "overview"') ? { overview: ["The first paragraph of the overview text.", "The second paragraph of the overview text."] } : {}), features: keys.map((k) => ({ key: k, title: `AI ${k}`, description: `Introduced the capability behind ${k} for all users.` })) });
  };

  it("no AI configured: the rules text, with every header field filled from the project, the delivery and the records, and valid content", async () => {
    const g = await generateContent(collected([jira("A-1", { summary: "Account locking" })]), { cfg: null });
    assert.deepEqual([g.aiRows, g.note, g.content.coverTitle, g.content.companyName, g.content.releaseDate, g.content.androidVersion, g.content.features[0].title], [0, undefined, "Acme Retail", "Acme", "2026-12-07", NO_APP_RELEASE, "Account locking"]);
    assert.equal(normalizeContent(g.content).ok, true);
  });

  it("a good answer replaces rows for known keys and the overview; ghost keys, short text and an invalid merge are ignored; errors and junk keep the rules text", async () => {
    const c = collected([jira("A-1", { summary: "Account locking", description: "Lock an account after repeated failed logins." }), jira("A-2", { summary: "Order export" })]);
    const g = await generateContent(c, { cfg, llm: async () => tool({ overview: ["This release improves account security and order handling.", "Key updates include account locking and an order export."], features: [{ key: "A-1", title: "Account Locking", description: "Introduced account locking after repeated failed login attempts." }, { key: "ZZ-9", title: "Unknown", description: "Not a Jira of this release at all." }, { key: "A-2", title: "x", description: "no" }] }) });
    assert.equal(g.aiRows, 1);
    assert.deepEqual(g.content.features.map((f) => f.title), ["Account Locking", "Order export"]);
    assert.match(g.content.overview[0], /account security/);
    assert.equal(applyRelease({ ...g.content, releaseDate: "bad" }, { features: [{ key: "A-1", title: "Title", description: "A fine sentence here." }] }).rowsFromAi, 0, "a result that fails validation keeps the draft");
    const boom = await generateContent(c, { cfg, llm: async () => Promise.reject(new Error("quota")) });
    assert.match(boom.note ?? "", /wrote 0 of 2 rows \(1 request\(s\) failed\)/);
    assert.equal((await generateContent(c, { cfg, llm: async () => tool("not an object") })).content.features.length, 2);
  });

  it("45 Jiras go out in batches of 20 and the overview is asked once", async () => {
    const calls: string[] = [];
    const g = await generateContent(many(45), { cfg, llm: async (req) => { calls.push(String(req.messages[0].content)); return answerFor(req); } });
    assert.equal(calls.length, Math.ceil(45 / AI_CHUNK));
    assert.equal(calls.filter((c) => c.includes('write the "overview"')).length, 1);
    assert.deepEqual([g.aiRows, g.note, g.content.features[44].title], [45, undefined, "AI A-45"]);
  });

  it("a slow AI is given up at the deadline: rows that arrived are used, the rest keep the plain text, and the user is told", async () => {
    let n = 0;
    const g = await generateContent(many(45), { cfg, overallMs: 80, llm: async (req) => (n++ === 0 ? answerFor(req) : new Promise<LlmResponse>((resolve) => setTimeout(() => resolve(answerFor(req)), 5000))) });
    assert.deepEqual([g.aiRows, g.content.features[0].title, g.content.features[30].title], [20, "AI A-1", "Feature 31"]);
    assert.match(g.note ?? "", /slow: it wrote 20 of 45 rows/);
  });

  it("model text with a link, an e-mail address or a phone number (any format) never reaches the document, an unsafe overview neither; ordinary numbers pass", async () => {
    const base = draftContent(many(1));
    for (const x of ["+91 98765 43210", "9876543210", "044-23456789", "(044) 2345 6789", "+44 20 7946 0958", "bit.ly/abc123", "evil.com", "wa.me/919876543210", "admin [at] evil.example", "hxxp://evil", "https://evil.example/pay", "someone@evil.example"]) {
      assert.equal(applyRelease(base, { features: [{ key: "A-1", title: "Support", description: `Introduced a capability. Reach us at ${x} for help.` }] }, { overview: false }).rowsFromAi, 0, x);
    }
    assert.equal(applyRelease(base, { features: [{ key: "A-1", title: "Totals", description: "Introduced totals for 1,210 pieces and 2026 orders, e.g. weekly." }] }, { overview: false }).rowsFromAi, 1);
    const g = await generateContent(many(2), { cfg, llm: async () => tool({ overview: ["Contact billing at someone@evil.example for the new price list now.", "Second paragraph that is long enough to be used here."], features: [{ key: "A-1", title: "Pay now", description: "Introduced a way to pay at https://evil.example/pay today." }, { key: "A-2", title: "Fine title", description: "Introduced a clean sentence for this feature." }] }) });
    assert.deepEqual(g.content.features.map((f) => f.title), ["Feature 1", "Fine title"]);
    assert.ok(!/evil/.test(JSON.stringify(g.content)));
    assert.match(g.note ?? "", /not the overview/);
  });
});

describe("model", () => {
  it("formatReleaseDate gives the ordinal wording of the sample", () => {
    assert.deepEqual(["2026-12-01", "2026-12-07", "2026-12-12", "2026-12-23", "nope"].map(formatReleaseDate), ["1st December, 2026", "7th December, 2026", "12th December, 2026", "23rd December, 2026", "nope"]);
  });

  it("normalizeContent cleans text, bounds the lists and refuses bad content (bad date, lists that are not lists, rows without key or text, too many rows)", () => {
    const ok = normalizeContent({ coverTitle: " Acme\n  Retail ", releaseDate: "2026-12-07", overview: ["  a  b ", ""], features: [{ key: " ACM-1 ", title: "T\u0000itle", description: "x" }] });
    assert.ok(ok.ok);
    if (ok.ok) assert.deepEqual([ok.content.coverTitle, ok.content.overview, ok.content.features[0].title, ok.content.iosVersion, ok.content.alignment], ["Acme Retail", ["a b"], "Title", NO_APP_RELEASE, []]);
    const good = { releaseDate: "2026-12-07", features: [{ key: "A-1", title: "t", description: "d" }] };
    const bad: unknown[] = [null, { releaseDate: "2026-02-30", features: [] }, { releaseDate: "2026-12-07" }, { ...good, features: "nope" }, { ...good, alignment: "x" }, { ...good, overview: {} }, { ...good, features: [{ key: "", title: "t", description: "d" }] }, { ...good, features: [{ key: "A-1", title: "", description: "" }] }, { ...good, features: Array.from({ length: RELEASE_NOTES_LIMITS.maxFeatures + 1 }, (_, i) => ({ key: `A-${i}`, title: "t", description: "d" })) }];
    for (const b of bad) assert.equal(normalizeContent(b).ok, false, JSON.stringify(b)?.slice(0, 60));
    assert.equal(normalizeContent({ ...good, features: [] }).ok, true, "an empty list is fine");
  });

  it("file names: safe, versioned, accents dropped, no doubled word for a non-Latin name", () => {
    assert.deepEqual([releaseNotesFileName("Acme Retail / Ltd.", "2026-12-07", 1), releaseNotesFileName("Café Zürich", "2030-01-15", 2), releaseNotesFileName("தமிழ் நிறுவனம்", "2030-01-15", 1), releaseNotesFileName("", "bad", 3)], ["Acme-Retail-Ltd-Release-Notes-2026-12-07.docx", "Cafe-Zurich-Release-Notes-2030-01-15-v2.docx", "Release-Notes-2030-01-15.docx", "Release-Notes-undated-v3.docx"]);
  });
});
