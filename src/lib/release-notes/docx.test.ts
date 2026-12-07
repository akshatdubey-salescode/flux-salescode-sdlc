import assert from "node:assert/strict";
import { describe, it } from "node:test";
import JSZip from "jszip";
import { buildReleaseNotesDocx, esc } from "./docx";
import { NO_ALIGNMENT_TEXT, NO_APP_RELEASE, normalizeContent, RELEASE_NOTES_LIMITS, type ReleaseNotesContent } from "./model";

const base: ReleaseNotesContent = {
  coverTitle: "Acme Retail",
  companyName: "Acme",
  androidVersion: NO_APP_RELEASE,
  iosVersion: "3.4.1 (build 88)",
  releaseDate: "2026-12-07",
  overview: ["This release includes enhancements across Orders and Reports.", "Key updates include a bulk upload API."],
  features: [
    { key: "ACM-12", title: "Bulk Order Upload API", description: "Introduced an API to upload many orders at once." },
    { key: "ACM-15", title: "", description: "A row with no title." },
    { key: "ACM-20", title: "Fees & Taxes <new>", description: 'Shows "tax" lines; {{F_KEY}} stays text.' },
  ],
  alignment: [{ key: "ACM-12", title: "Disabled by configuration", text: "The upload API is off until the setting is enabled." }],
};

async function parts(content: ReleaseNotesContent) {
  const buf = await buildReleaseNotesDocx(content, { now: new Date("2026-12-07T05:30:00.123Z") });
  const zip = await JSZip.loadAsync(buf);
  return { buf, zip, doc: await zip.file("word/document.xml")!.async("string"), core: await zip.file("docProps/core.xml")!.async("string") };
}

/** A small well-formedness check: every opening tag is closed in order (the template and our replacements use no CDATA / comments). */
function assertBalanced(xml: string): void {
  const stack: string[] = [];
  for (const m of xml.matchAll(/<(\/?)([A-Za-z][\w:.-]*)((?:\s+[^<>]*?)?)(\/?)>/g)) {
    const [, closing, name, , selfClosing] = m;
    if (selfClosing) continue;
    if (closing) assert.equal(stack.pop(), name, `unbalanced </${name}>`);
    else stack.push(name);
  }
  assert.deepEqual(stack, [], "unclosed tags");
}

const textOf = (xml: string) => [...xml.matchAll(/<w:t[^>]*>([^<]*)<\/w:t>/g)].map((m) => m[1]).join("|");

describe("buildReleaseNotesDocx", () => {
  it("fills the header block, the overview and both tables; no token is left; rows are cloned per item", async () => {
    const { doc } = await parts(base);
    assert.ok(!/\{\{[A-Z_]+\}\}/.test(doc));
    const t = textOf(doc);
    for (const s of ["Acme Retail", "NA (No App Release)", "3.4.1 (build 88)", "7th December, 2026", "Acme", "enhancements across Orders and Reports", "ACM-12", "Bulk Order Upload API:", "Introduced an API to upload many orders at once.", "Disabled by configuration:", "1. Overview", "2. What", "3. Alignment Points"]) {
      assert.ok(t.includes(s), `missing "${s}"`);
    }
    assert.equal((doc.match(/Acme Retail/g) ?? []).length, 2, "the cover title is in the text box and in its fallback");
    assert.equal((doc.match(/<w:tr>/g) ?? []).length, 2 + 3 + 1, "2 header rows + 3 features + 1 alignment");
    assert.ok(doc.includes('w:fill="E3EEF4"') && doc.includes('w:fill="F5F9FB"') && !doc.includes("tblCellSpacing"), "light header fill, banded rows, no cell spacing");
    assertBalanced(doc);
  });

  it("user text is escaped and never becomes markup or a template token; characters XML cannot hold are cleaned out; a row without a title has no bold lead", async () => {
    const { doc } = await parts(base);
    assert.ok(doc.includes("Fees &amp; Taxes &lt;new&gt;:") && doc.includes("&quot;tax&quot;") && doc.includes("&#123;&#123;F_KEY}}"));
    assert.equal(esc("a&b<c>\"d{e"), "a&amp;b&lt;c&gt;&quot;d&#123;e");
    assert.ok(!doc.slice(doc.indexOf("ACM-15"), doc.indexOf("ACM-20")).includes("Strong"), "no bold run for an empty title");

    const checked = normalizeContent({ ...base, features: [{ key: "ACM-1", title: "Title\uFFFF end\uFFFE", description: "Lone \uD800 high, a control \u0001 char, and a pair \u{1F600} that stays." }], alignment: [] });
    assert.ok(checked.ok);
    if (!checked.ok) return;
    assert.equal(checked.content.features[0].description, "Lone high, a control char, and a pair \u{1F600} that stays.");
    const clean = (await parts(checked.content)).doc;
    assert.equal(/[^\u0009\u000A\u000D\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/u.test(clean), false, "document.xml holds only XML 1.0 characters");
    assertBalanced(clean);
  });

  it("empty lists keep both sections with one 'none' row", async () => {
    const t = textOf((await parts({ ...base, features: [], alignment: [] })).doc);
    assert.ok(t.includes(NO_ALIGNMENT_TEXT) && t.includes("No features in this release."));
  });

  it("200 features + 100 alignment points stay well-formed and small; the file has the brand images and no person, e-mail or embedded font from the sample document", async () => {
    const features = Array.from({ length: RELEASE_NOTES_LIMITS.maxFeatures }, (_, i) => ({ key: `ACM-${i}`, title: `Feature ${i}`, description: "x".repeat(300) }));
    const alignment = Array.from({ length: RELEASE_NOTES_LIMITS.maxAlignment }, (_, i) => ({ key: `ACM-${i}`, title: "", text: `Point ${i}` }));
    const big = await parts({ ...base, features, alignment });
    assert.equal((big.doc.match(/<w:tr>/g) ?? []).length, 2 + 200 + 100);
    assertBalanced(big.doc);
    const { zip, core, buf } = await parts(base);
    assert.ok(buf.length < 200 * 1024 && big.buf.length < 200 * 1024, "no embedded fonts: the file stays small");
    assert.ok(zip.file("word/media/image1.png") && zip.file("word/media/image2.png"));
    assert.ok(core.includes("<dc:creator>Flux</dc:creator>") && core.includes("<cp:lastModifiedBy>Flux</cp:lastModifiedBy>") && core.includes("2026-12-07T05:30:00Z") && !core.includes("{{"));
    for (const part of Object.keys(zip.files).filter((n) => /\.(xml|rels)$/.test(n))) {
      const s = await zip.file(part)!.async("string");
      assert.ok(!/[\w.+-]+@[\w-]+\.[\w.-]+/.test(s) && !/odttf|embedRegular|embedTrueTypeFonts/.test(s), `${part} holds an e-mail address or a font reference`);
    }
    assert.deepEqual(Object.keys(zip.files).filter((n) => n.startsWith("word/fonts/")), []);
  });
});
