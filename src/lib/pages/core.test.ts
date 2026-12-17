import test from "node:test";
import assert from "node:assert/strict";
import {
  buildViewerHeaders,
  canDeletePage,
  canEditPage,
  canModeratePages,
  canSeeAllPages,
  canSeeInList,
  isAcceptedHtmlContentType,
  PAGE_MAX_BYTES,
  signInRedirectPath,
  suggestSlug,
  tokenWriteDecision,
  validateDescription,
  validateHtmlBytes,
  validateHtmlFileMeta,
  validateSlug,
  validateTitle,
} from "./core";

const enc = (s: string) => new TextEncoder().encode(s);

test("validateSlug accepts lowercase-kebab 3–60 chars and normalises case/whitespace", () => {
  assert.deepEqual(validateSlug("team-roadmap"), { ok: true, value: "team-roadmap" });
  assert.deepEqual(validateSlug("  Q3-Plan "), { ok: true, value: "q3-plan" });
  assert.equal(validateSlug("abc").ok, true);
  assert.equal(validateSlug("a".repeat(60)).ok, true);
});

test("validateSlug rejects bad shapes, lengths and reserved words", () => {
  for (const bad of ["ab", "a".repeat(61), "-abc", "abc-", "a--b", "a_b", "a b", "a.html", "../etc", "café", ""]) {
    assert.equal(validateSlug(bad).ok, false, bad);
  }
  for (const reserved of ["new", "admin", "api", "pages", "sign-in", "edit"]) {
    const r = validateSlug(reserved);
    assert.equal(r.ok, false, reserved);
    if (!r.ok) assert.match(r.error, /reserved/);
  }
});

test("suggestSlug derives a valid slug from the title, or empty when it can't", () => {
  assert.equal(suggestSlug("Q3 Roadmap — Draft!"), "q3-roadmap-draft");
  assert.equal(suggestSlug("  Café résumé  "), "cafe-resume");
  assert.equal(suggestSlug("!!"), "");
  assert.equal(suggestSlug("ab"), "");
  assert.equal(suggestSlug("New"), "new-page");
  const long = suggestSlug("word ".repeat(40));
  assert.ok(long.length <= 60);
  assert.equal(validateSlug(long).ok, true);
  for (const t of ["Weekly Sales Summary", "API Docs v2", "  -- Demo --  "]) {
    const s = suggestSlug(t);
    assert.equal(validateSlug(s).ok, true, `${t} → ${s}`);
  }
});

test("title and description limits", () => {
  assert.deepEqual(validateTitle("  Hello  "), { ok: true, value: "Hello" });
  assert.equal(validateTitle("   ").ok, false);
  assert.equal(validateTitle("x".repeat(121)).ok, false);
  assert.deepEqual(validateDescription(""), { ok: true, value: null });
  assert.deepEqual(validateDescription(undefined), { ok: true, value: null });
  assert.deepEqual(validateDescription(" short "), { ok: true, value: "short" });
  assert.equal(validateDescription("x".repeat(301)).ok, false);
});

test("validateHtmlBytes enforces the 2 MB cap with a clear message", () => {
  assert.equal(validateHtmlBytes(new Uint8Array(PAGE_MAX_BYTES).fill(0x61)).ok, true);
  const tooBig = validateHtmlBytes(new Uint8Array(PAGE_MAX_BYTES + 1).fill(0x61));
  assert.equal(tooBig.ok, false);
  if (!tooBig.ok) assert.match(tooBig.error, /over the 2 MB limit/);
});

test("validateHtmlBytes requires UTF-8 text, strips the BOM and reports byte size", () => {
  const ok = validateHtmlBytes(enc("<h1>Héllo</h1>"));
  assert.ok(ok.ok);
  if (ok.ok) {
    assert.equal(ok.value.html, "<h1>Héllo</h1>");
    assert.equal(ok.value.sizeBytes, 15);
  }
  const bom = validateHtmlBytes(new Uint8Array([0xef, 0xbb, 0xbf, ...enc("<p>x</p>")]));
  assert.ok(bom.ok && bom.value.html === "<p>x</p>");

  const latin1 = validateHtmlBytes(new Uint8Array([0x3c, 0x70, 0x3e, 0xe9, 0x3c]));
  assert.equal(latin1.ok, false);
  if (!latin1.ok) assert.match(latin1.error, /UTF-8/);

  assert.equal(validateHtmlBytes(new Uint8Array([0x3c, 0x00, 0x3e])).ok, false);
  assert.equal(validateHtmlBytes(new Uint8Array()).ok, false);
  assert.equal(validateHtmlBytes(enc("   \n ")).ok, false);
});

test("validateHtmlFileMeta checks extension, reported type and size", () => {
  assert.equal(validateHtmlFileMeta({ name: "report.html", type: "text/html", size: 10 }).ok, true);
  assert.equal(validateHtmlFileMeta({ name: "REPORT.HTM", type: "", size: 10 }).ok, true);
  assert.equal(validateHtmlFileMeta({ name: "report.pdf", type: "application/pdf", size: 10 }).ok, false);
  assert.equal(validateHtmlFileMeta({ name: "report.html", type: "application/octet-stream", size: 10 }).ok, false);
  assert.equal(validateHtmlFileMeta({ name: "report.html", type: "text/html", size: PAGE_MAX_BYTES + 1 }).ok, false);
});

test("token API content type: text/html with no charset or UTF-8 only", () => {
  assert.equal(isAcceptedHtmlContentType("text/html"), true);
  assert.equal(isAcceptedHtmlContentType("Text/HTML; charset=UTF-8"), true);
  assert.equal(isAcceptedHtmlContentType('text/html; charset="utf-8"'), true);
  assert.equal(isAcceptedHtmlContentType("text/html; charset=iso-8859-1"), false);
  assert.equal(isAcceptedHtmlContentType("application/json"), false);
  assert.equal(isAcceptedHtmlContentType("text/plain"), false);
  assert.equal(isAcceptedHtmlContentType(null), false);
});

const owner = { id: "owner@example.com", role: "USER" as const };
const other = { id: "other@example.com", role: "USER" as const };
const admin = { id: "admin@example.com", role: "ADMIN" as const };
const superuser = { id: "su@example.com", role: "SUPERUSER" as const };
const page = { ownerEmail: "Owner@example.com" };

test("only the owner can edit; owner or admin can delete; admins moderate", () => {
  assert.equal(canEditPage(owner, page), true);
  assert.equal(canEditPage(other, page), false);
  assert.equal(canEditPage(admin, page), false);
  assert.equal(canDeletePage(owner, page), true);
  assert.equal(canDeletePage(other, page), false);
  assert.equal(canDeletePage(admin, page), true);
  assert.equal(canModeratePages(other), false);
  assert.equal(canModeratePages(admin), true);
  assert.equal(canModeratePages(superuser), true);
  assert.equal(canSeeAllPages(other), false);
  assert.equal(canSeeAllPages(admin), false);
  assert.equal(canSeeAllPages(superuser), true);
});

test("taken-down pages are listed only to their owner and admins", () => {
  const down = { ...page, takenDownAt: new Date() };
  const live = { ...page, takenDownAt: null };
  assert.equal(canSeeInList(other, live), true);
  assert.equal(canSeeInList(other, down), false);
  assert.equal(canSeeInList(owner, down), true);
  assert.equal(canSeeInList(admin, down), true);
});

test("token writes: create when missing, replace only own pages, 403 without a creator", () => {
  assert.deepEqual(tokenWriteDecision("su@example.com", null), { ok: true, action: "create" });
  assert.deepEqual(tokenWriteDecision("SU@example.com", { ownerEmail: "su@example.com" }), {
    ok: true,
    action: "replace",
  });
  const foreign = tokenWriteDecision("su@example.com", page);
  assert.equal(foreign.ok, false);
  if (!foreign.ok) assert.equal(foreign.status, 403);
  const orphan = tokenWriteDecision(null, null);
  assert.equal(orphan.ok, false);
  if (!orphan.ok) assert.equal(orphan.status, 403);
});

test("viewer headers sandbox the page without allow-same-origin", () => {
  const h = buildViewerHeaders();
  const csp = h["Content-Security-Policy"];
  assert.match(csp, /^sandbox /);
  assert.ok(!csp.includes("allow-same-origin"), csp);
  assert.ok(!csp.includes("allow-top-navigation"), csp);
  for (const flag of ["allow-scripts", "allow-popups", "allow-forms", "allow-downloads", "allow-modals"]) {
    assert.ok(csp.split(/\s+/).includes(flag), flag);
  }
  assert.equal(h["Content-Type"], "text/html; charset=utf-8");
  assert.equal(h["X-Content-Type-Options"], "nosniff");
  assert.equal(h["X-Robots-Tag"], "noindex, nofollow");
  assert.equal(h["Cache-Control"], "private, no-store");
  assert.equal(h["Referrer-Policy"], "no-referrer");
});

test("sign-in redirect carries the page path as callbackUrl", () => {
  assert.equal(signInRedirectPath("/p/team-roadmap"), "/sign-in?callbackUrl=%2Fp%2Fteam-roadmap");
});
