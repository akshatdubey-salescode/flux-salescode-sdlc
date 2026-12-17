// Pure helpers for Pages (hosted single-file HTML). No server imports, so
// client components and tests can share them. Overview: docs/pages/README.md.

import { hasMinRole, type UserRole } from "@/lib/auth/types";

export const PAGE_MAX_BYTES = 2 * 1024 * 1024;
export const PAGE_MAX_LABEL = "2 MB";
export const TITLE_MAX = 120;
export const DESCRIPTION_MAX = 300;
export const SLUG_MIN = 3;
export const SLUG_MAX = 60;

/** Lowercase-kebab: letters/digits in groups joined by single hyphens. */
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * Slugs that read like app routes or system words. Rejected so a page link
 * can never be mistaken for (or later collide with) a Flux screen.
 */
export const RESERVED_SLUGS: ReadonlySet<string> = new Set([
  "new",
  "edit",
  "delete",
  "admin",
  "api",
  "app",
  "p",
  "page",
  "pages",
  "static",
  "assets",
  "public",
  "index",
  "home",
  "login",
  "logout",
  "sign-in",
  "sign-out",
  "signin",
  "signout",
  "auth",
  "settings",
  "superuser",
  "unauthorized",
  "null",
  "undefined",
  "favicon",
  "robots",
  "sitemap",
  "flux",
]);

export type Check<T = undefined> = { ok: true; value: T } | { ok: false; error: string };

/** Validates a page slug (the stable part of /p/<slug>). Input is lowercased and trimmed first. */
export function validateSlug(raw: string): Check<string> {
  const slug = raw.trim().toLowerCase();
  if (slug.length < SLUG_MIN || slug.length > SLUG_MAX) {
    return { ok: false, error: `Link name must be ${SLUG_MIN}–${SLUG_MAX} characters.` };
  }
  if (!SLUG_RE.test(slug)) {
    return {
      ok: false,
      error: "Link name can only use lowercase letters, numbers and single hyphens (e.g. team-roadmap).",
    };
  }
  if (RESERVED_SLUGS.has(slug)) return { ok: false, error: `"${slug}" is reserved. Pick another link name.` };
  return { ok: true, value: slug };
}

/** "Q3 Roadmap — Draft!" → "q3-roadmap-draft". Empty when nothing usable remains. */
export function suggestSlug(title: string): string {
  const slug = title
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, SLUG_MAX)
    .replace(/-+$/g, "");
  if (slug.length < SLUG_MIN) return "";
  return RESERVED_SLUGS.has(slug) ? `${slug}-page` : slug;
}

export function validateTitle(raw: string): Check<string> {
  const title = raw.trim();
  if (!title) return { ok: false, error: "Give the page a title." };
  if (title.length > TITLE_MAX) return { ok: false, error: `Title must be ${TITLE_MAX} characters or fewer.` };
  return { ok: true, value: title };
}

/** Optional; empty becomes null. */
export function validateDescription(raw: string | null | undefined): Check<string | null> {
  const d = (raw ?? "").trim();
  if (!d) return { ok: true, value: null };
  if (d.length > DESCRIPTION_MAX) {
    return { ok: false, error: `Description must be ${DESCRIPTION_MAX} characters or fewer.` };
  }
  return { ok: true, value: d };
}

// ---------------------------------------------------------------------------
// Uploaded HTML
// ---------------------------------------------------------------------------

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10 * 1024 ? 1 : 0)} KB`;
  // Two decimals so a file just over the limit doesn't read as "2.0 MB".
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

/** File picker check: .html/.htm name, and a browser-reported type that is empty or text. */
export function validateHtmlFileMeta(file: { name: string; type: string; size: number }): Check {
  if (!/\.html?$/i.test(file.name)) return { ok: false, error: "Choose an .html or .htm file." };
  const type = file.type.toLowerCase();
  if (type && !type.startsWith("text/")) return { ok: false, error: "That file isn't an HTML text file." };
  if (file.size > PAGE_MAX_BYTES) {
    return { ok: false, error: `That file is over the ${PAGE_MAX_LABEL} limit (${formatBytes(file.size)}). Pages can be at most ${PAGE_MAX_LABEL}.` };
  }
  return { ok: true, value: undefined };
}

/**
 * Size, UTF-8 and text checks on the raw bytes. Returns the decoded HTML
 * (BOM stripped) and its stored byte size.
 */
export function validateHtmlBytes(bytes: Uint8Array): Check<{ html: string; sizeBytes: number }> {
  if (bytes.byteLength === 0) return { ok: false, error: "The file is empty." };
  if (bytes.byteLength > PAGE_MAX_BYTES) {
    return {
      ok: false,
      error: `The file is over the ${PAGE_MAX_LABEL} limit (${formatBytes(bytes.byteLength)}). Pages can be at most ${PAGE_MAX_LABEL}.`,
    };
  }
  let html: string;
  try {
    // ignoreBOM: false (default) strips a leading UTF-8 BOM.
    html = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return { ok: false, error: "The file isn't valid UTF-8 text. Save it as UTF-8 and try again." };
  }
  // Postgres text can't hold NUL, and no real HTML file contains one.
  if (html.includes("\u0000")) return { ok: false, error: "The file contains binary data, not HTML text." };
  if (!html.trim()) return { ok: false, error: "The file is empty." };
  return { ok: true, value: { html, sizeBytes: new TextEncoder().encode(html).byteLength } };
}

/** For the token API: Content-Type must be text/html, with no charset or a UTF-8 one. */
export function isAcceptedHtmlContentType(header: string | null): boolean {
  if (!header) return false;
  const [type, ...params] = header.split(";").map((p) => p.trim().toLowerCase());
  if (type !== "text/html") return false;
  const charset = params.find((p) => p.startsWith("charset="))?.slice("charset=".length).replace(/"/g, "");
  return !charset || charset === "utf-8" || charset === "utf8";
}

// ---------------------------------------------------------------------------
// Permissions
// ---------------------------------------------------------------------------

type Actor = { id: string; role: UserRole };
type Owned = { ownerEmail: string };

/** Replace HTML, edit title/description, delete: the owner only. */
export function canEditPage(user: Actor, page: Owned): boolean {
  return user.id.toLowerCase() === page.ownerEmail.toLowerCase();
}

/** Take down / restore any page (same bar as Discover take-down, ADR-0002). */
export function canModeratePages(user: Pick<Actor, "role">): boolean {
  return hasMinRole(user.role, "ADMIN");
}

/** Only superusers get the "All pages" tab; everyone else lists just their own pages. */
export function canSeeAllPages(user: Pick<Actor, "role">): boolean {
  return hasMinRole(user.role, "SUPERUSER");
}

/** Owner or admin may delete (admins can also hard-delete, as in Discover). */
export function canDeletePage(user: Actor, page: Owned): boolean {
  return canEditPage(user, page) || canModeratePages(user);
}

/** Live pages are listed to everyone; taken-down ones only to their owner and admins. */
export function canSeeInList(user: Actor, page: Owned & { takenDownAt: Date | null }): boolean {
  return !page.takenDownAt || canEditPage(user, page) || canModeratePages(user);
}

/** Token API: create when missing; replace only when the token's creator owns the page. */
export function tokenWriteDecision(
  createdBy: string | null,
  existing: Owned | null,
): { ok: true; action: "create" | "replace" } | { ok: false; status: 403; message: string } {
  if (!createdBy) {
    return {
      ok: false,
      status: 403,
      message: "This token's creator no longer exists, so pages can't be attributed to anyone. Ask a superuser for a new token.",
    };
  }
  if (!existing) return { ok: true, action: "create" };
  if (existing.ownerEmail.toLowerCase() !== createdBy.toLowerCase()) {
    return { ok: false, status: 403, message: "This page belongs to someone else; this token can't replace it." };
  }
  return { ok: true, action: "replace" };
}

// ---------------------------------------------------------------------------
// Viewer
// ---------------------------------------------------------------------------

export function pagePath(slug: string): string {
  return `/p/${slug}`;
}

/**
 * Sandbox flags for uploaded HTML. Deliberately NO allow-same-origin: the page
 * gets an opaque origin, so its scripts can't make credentialed, readable
 * calls to Flux APIs or server actions as the viewer. Also no
 * allow-top-navigation, so it can't navigate the tab elsewhere on its own.
 */
export const VIEWER_SANDBOX_FLAGS = [
  "allow-scripts",
  "allow-popups",
  "allow-popups-to-escape-sandbox",
  "allow-forms",
  "allow-downloads",
  "allow-modals",
] as const;

/** Response headers for a hosted page at /p/<slug>. */
export function buildViewerHeaders(): Record<string, string> {
  return {
    "Content-Type": "text/html; charset=utf-8",
    "Content-Security-Policy": `sandbox ${VIEWER_SANDBOX_FLAGS.join(" ")}`,
    "X-Content-Type-Options": "nosniff",
    "X-Robots-Tag": "noindex, nofollow",
    "Cache-Control": "private, no-store",
    "Referrer-Policy": "no-referrer",
  };
}

/** /sign-in?callbackUrl=/p/<slug>, built like src/proxy.ts does. */
export function signInRedirectPath(pathname: string): string {
  const params = new URLSearchParams();
  params.set("callbackUrl", pathname);
  return `/sign-in?${params.toString()}`;
}
