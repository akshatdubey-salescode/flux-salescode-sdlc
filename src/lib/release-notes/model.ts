/**
 * The content of one release-notes document, and the bounds that keep it small and safe.
 *
 * The layout is fixed (see template/release-notes.docx): a cover title, an info block (Android / iOS version, release date, company),
 * "1. Overview", "2. What's New" (Ticket ID | Feature Description) and "3. Alignment Points" (Ticket ID | Alignment Point).
 * Everything else comes from this model, so the same document shape serves every project. Pure: no I/O.
 */

export const RELEASE_NOTES_LIMITS = {
  /** Feature rows / alignment rows / overview paragraphs in one document. */
  maxFeatures: 200,
  maxAlignment: 100,
  maxOverview: 6,
  /** Characters. */
  keyMax: 80,
  titleMax: 200,
  textMax: 1500,
  overviewMax: 2000,
  fieldMax: 120,
  labelMax: 120,
  /** Per document / per movement. */
  maxRevisions: 20,
  maxDocsPerMovement: 50,
  /** A generated file larger than this is refused before it is stored. */
  maxFileBytes: 8 * 1024 * 1024,
  /** Jiras one document can be made from. */
  maxJiras: 200,
} as const;

export interface ReleaseFeature {
  /** The Jira key shown in the Ticket ID column. */
  key: string;
  /** The bold lead of the row ("Account Locking & Unlocking Workflow"); the colon is added when the file is built. */
  title: string;
  description: string;
}

export interface ReleaseAlignment {
  key: string;
  /** Optional bold lead of the point. */
  title: string;
  text: string;
}

export interface ReleaseNotesContent {
  /** The big title on the cover (the project / client name). */
  coverTitle: string;
  companyName: string;
  androidVersion: string;
  iosVersion: string;
  /** yyyy-mm-dd. */
  releaseDate: string;
  overview: string[];
  features: ReleaseFeature[];
  alignment: ReleaseAlignment[];
}

export const NO_APP_RELEASE = "NA (No App Release)";
/** The alignment table of a release with nothing to align shows this one row. */
export const NO_ALIGNMENT_TEXT = "No alignment points for this release.";

/** Characters XML 1.0 cannot hold (control characters, U+FFFE / U+FFFF) and unpaired surrogates: a document.xml with one is a corrupt .docx. */
const XML_INVALID = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

/** XML-invalid characters out, whitespace runs collapsed (a newline inside a table cell becomes a space), trimmed, capped (never in the middle of a surrogate pair). */
export function cleanText(v: unknown, max: number): string {
  if (typeof v !== "string") return "";
  const s = v.replace(XML_INVALID, "").replace(/\s+/g, " ").trim();
  if (s.length <= max) return s;
  let cut = max - 1;
  if (/[\uD800-\uDBFF]/.test(s[cut - 1] ?? "")) cut--; // do not split a surrogate pair
  return `${s.slice(0, cut).trimEnd()}\u2026`;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export function isIsoDate(v: unknown): v is string {
  if (typeof v !== "string" || !ISO_DATE.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** 2026-12-07 -> "7th December, 2026" (the wording of the sample release notes). */
export function formatReleaseDate(iso: string): string {
  if (!isIsoDate(iso)) return iso;
  const [y, m, d] = iso.split("-").map(Number);
  const suffix = d % 100 >= 11 && d % 100 <= 13 ? "th" : ({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[d % 10] ?? "th";
  return `${d}${suffix} ${MONTHS[m - 1]}, ${y}`;
}

export type NormalizeResult = { ok: true; content: ReleaseNotesContent } | { ok: false; error: string };

const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/**
 * Validate and clean content from a client (an edit) or from the generator. Returns cleaned text; refuses too many rows, a bad date, and
 * rows without a key or without any text. Never throws.
 */
export function normalizeContent(input: unknown): NormalizeResult {
  const o = obj(input);
  const L = RELEASE_NOTES_LIMITS;
  const releaseDate = typeof o.releaseDate === "string" ? o.releaseDate.trim() : "";
  if (!isIsoDate(releaseDate)) return { ok: false, error: "The release date must be a date (yyyy-mm-dd)" };

  // The three lists must be lists (a missing "features" would otherwise silently become an empty table); alignment / overview may be absent.
  if (!Array.isArray(o.features)) return { ok: false, error: "features must be a list" };
  for (const k of ["alignment", "overview"] as const) if (o[k] !== undefined && !Array.isArray(o[k])) return { ok: false, error: `${k} must be a list` };
  const rawFeatures = list(o.features);
  const rawAlignment = list(o.alignment);
  const rawOverview = list(o.overview);
  if (rawFeatures.length > L.maxFeatures) return { ok: false, error: `At most ${L.maxFeatures} features` };
  if (rawAlignment.length > L.maxAlignment) return { ok: false, error: `At most ${L.maxAlignment} alignment points` };
  if (rawOverview.length > L.maxOverview) return { ok: false, error: `At most ${L.maxOverview} overview paragraphs` };

  const features: ReleaseFeature[] = [];
  for (const [i, r] of rawFeatures.entries()) {
    const f = obj(r);
    const key = cleanText(f.key, L.keyMax);
    const title = cleanText(f.title, L.titleMax);
    const description = cleanText(f.description, L.textMax);
    if (!key) return { ok: false, error: `Feature ${i + 1} needs a ticket ID` };
    if (!title && !description) return { ok: false, error: `Feature ${i + 1} (${key}) needs a title or a description` };
    features.push({ key, title, description });
  }
  const alignment: ReleaseAlignment[] = [];
  for (const [i, r] of rawAlignment.entries()) {
    const a = obj(r);
    const key = cleanText(a.key, L.keyMax);
    const title = cleanText(a.title, L.titleMax);
    const text = cleanText(a.text, L.textMax);
    if (!key) return { ok: false, error: `Alignment point ${i + 1} needs a ticket ID` };
    if (!title && !text) return { ok: false, error: `Alignment point ${i + 1} (${key}) needs a title or a text` };
    alignment.push({ key, title, text });
  }
  const overview = rawOverview.map((p) => cleanText(p, L.overviewMax)).filter(Boolean);

  return {
    ok: true,
    content: {
      coverTitle: cleanText(o.coverTitle, L.fieldMax),
      companyName: cleanText(o.companyName, L.fieldMax),
      androidVersion: cleanText(o.androidVersion, L.fieldMax) || NO_APP_RELEASE,
      iosVersion: cleanText(o.iosVersion, L.fieldMax) || NO_APP_RELEASE,
      releaseDate,
      overview,
      features,
      alignment,
    },
  };
}

/** A file name for the download: "<client>-Release-Notes-<date>[-v<rev>].docx", letters and digits only (accents dropped), hyphens between words. */
export function releaseNotesFileName(coverTitle: string, releaseDate: string, rev: number): string {
  const slug = coverTitle
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .replace(/[^A-Za-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/g, "");
  return `${slug ? `${slug}-` : ""}Release-Notes-${isIsoDate(releaseDate) ? releaseDate : "undated"}${rev > 1 ? `-v${rev}` : ""}.docx`;
}
