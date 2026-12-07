import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { contentDirty, downloadHref, moveRow, pruneSelection, removeRow, toggleKey } from "./release-notes-logic";
import type { ReleaseNotesContent } from "@/lib/release-notes/model";

describe("release notes tab helpers", () => {
  it("download links (final copy or a version) and the selection: toggle, drop keys that are no longer selectable", () => {
    assert.equal(downloadHref("/x/release-notes", "n 1"), "/x/release-notes/n%201/download");
    assert.equal(downloadHref("/x/release-notes", "n", 3), "/x/release-notes/n/download?rev=3");
    const s = toggleKey(new Set(["A-1"]), "A-2");
    assert.deepEqual([...s, ...toggleKey(s, "A-1"), "|", ...pruneSelection(s, ["A-2", "A-3"])], ["A-1", "A-2", "A-2", "|", "A-2"]);
  });

  it("rows move and are removed without touching the input; unsaved changes are detected", () => {
    const rows = ["a", "b", "c"];
    assert.deepEqual([moveRow(rows, 1, -1), moveRow(rows, 2, 1), removeRow(rows, 1), rows], [["b", "a", "c"], ["a", "b", "c"], ["a", "c"], ["a", "b", "c"]]);
    const c: ReleaseNotesContent = { coverTitle: "A", companyName: "A", androidVersion: "NA", iosVersion: "NA", releaseDate: "2026-12-07", overview: [], features: [], alignment: [] };
    assert.deepEqual([contentDirty(c, { ...c }), contentDirty(c, { ...c, overview: ["x"] })], [false, true]);
  });
});
