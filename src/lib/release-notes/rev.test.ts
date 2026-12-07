import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { descriptionText } from "./collect";
import { parseRev } from "./rev";

describe("parseRev", () => {
  it("is null for blank and a whole version number otherwise; lenient number forms are refused", () => {
    assert.equal(parseRev(null), null);
    assert.equal(parseRev(""), null);
    assert.equal(parseRev("3"), 3);
    for (const bad of ["abc", "0", "-1", "1.5", "1001", "Infinity", "NaN", "1e2", "0x10", " 3", "3 ", "٣"]) assert.throws(() => parseRev(bad), (e: unknown) => (e as { status?: number }).status === 400, bad);
  });
});

describe("descriptionText", () => {
  it("reads an ADF document as ADF and anything else as the text it is, even text that is valid JSON", () => {
    const adf = JSON.stringify({ type: "doc", version: 1, content: [{ type: "paragraph", content: [{ type: "text", text: "Hello world." }] }] });
    assert.equal(descriptionText(adf), "Hello world.");
    for (const plain of ["42", "true", "null", "[1,2]", '{"a":1}', "Just plain words."]) assert.equal(descriptionText(plain), plain);
    // stored as a JSON-encoded string of Jira wiki text: decoded
    assert.equal(descriptionText(JSON.stringify("h2. Objective\n\nLet users pick loadouts.")), "h2. Objective\n\nLet users pick loadouts.");
    assert.equal(descriptionText(null), "");
    assert.equal(descriptionText(""), "");
  });
});
