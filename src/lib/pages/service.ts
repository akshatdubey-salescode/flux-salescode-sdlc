// Server-side reads and writes for Pages (hosted single-file HTML).
// Pure validation/permission logic lives in ./core.ts.

import { and, desc, eq, isNull, or, sql, type SQL } from "drizzle-orm";
import { db } from "@/lib/db";
import { hostedPages } from "@/lib/db/schema";
import { displayName } from "@/lib/discover/service";
import { pagePath } from "./core";

export const PAGES_PATH = "/pages";

const appUrl = () => (process.env.NEXT_PUBLIC_APP_URL ?? "").replace(/\/$/, "");

/** Absolute link to a page, for API responses. */
export function pageUrl(slug: string, origin?: string): string {
  return `${appUrl() || (origin ?? "").replace(/\/$/, "")}${pagePath(slug)}`;
}

const ownerKekaNameSql = sql<string | null>`(select k.display_name from keka_employees k where k.email = ${hostedPages.ownerEmail} and k.display_name is not null order by k.employment_status nulls last limit 1)`;

export type PageListItem = {
  id: string;
  slug: string;
  title: string;
  description: string | null;
  sizeBytes: number;
  ownerEmail: string;
  ownerName: string;
  createdAt: Date;
  updatedAt: Date;
  takenDownAt: Date | null;
};

/**
 * Pages for the /pages list. Never selects `html` (up to 2 MB a row).
 * Live pages are listed to everyone; taken-down ones only to their owner and
 * to admins (so they can be restored). Mirrors canSeeInList in core.ts.
 */
export async function listPages(opts: {
  viewerId: string;
  viewerIsAdmin: boolean;
  q?: string;
  mine?: boolean;
  limit?: number;
}): Promise<PageListItem[]> {
  const conditions: SQL[] = [];
  if (opts.mine) conditions.push(eq(hostedPages.ownerEmail, opts.viewerId));
  else if (!opts.viewerIsAdmin) {
    conditions.push(or(isNull(hostedPages.takenDownAt), eq(hostedPages.ownerEmail, opts.viewerId))!);
  }
  const q = opts.q?.trim();
  if (q) conditions.push(sql`${hostedPages.title} ilike ${`%${q.replace(/[%_\\]/g, "\\$&")}%`}`);

  const rows = await db
    .select({
      id: hostedPages.id,
      slug: hostedPages.slug,
      title: hostedPages.title,
      description: hostedPages.description,
      sizeBytes: hostedPages.sizeBytes,
      ownerEmail: hostedPages.ownerEmail,
      ownerKekaName: ownerKekaNameSql,
      createdAt: hostedPages.createdAt,
      updatedAt: hostedPages.updatedAt,
      takenDownAt: hostedPages.takenDownAt,
    })
    .from(hostedPages)
    .where(conditions.length ? and(...conditions) : undefined)
    .orderBy(desc(hostedPages.updatedAt))
    .limit(opts.limit ?? 500);

  return rows.map(({ ownerKekaName, ...r }) => ({ ...r, ownerName: displayName(r.ownerEmail, ownerKekaName) }));
}

export async function countMyPages(userId: string): Promise<number> {
  const [r] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(hostedPages)
    .where(eq(hostedPages.ownerEmail, userId));
  return r?.n ?? 0;
}

/** Metadata only (no html), for permission checks. */
export async function getPageMeta(id: string) {
  const [p] = await db
    .select({
      id: hostedPages.id,
      slug: hostedPages.slug,
      ownerEmail: hostedPages.ownerEmail,
      takenDownAt: hostedPages.takenDownAt,
    })
    .from(hostedPages)
    .where(eq(hostedPages.id, id))
    .limit(1);
  return p ?? null;
}

export async function getPageMetaBySlug(slug: string) {
  const [p] = await db
    .select({
      id: hostedPages.id,
      slug: hostedPages.slug,
      ownerEmail: hostedPages.ownerEmail,
      takenDownAt: hostedPages.takenDownAt,
    })
    .from(hostedPages)
    .where(eq(hostedPages.slug, slug))
    .limit(1);
  return p ?? null;
}

export async function isSlugTaken(slug: string): Promise<boolean> {
  return Boolean(await getPageMetaBySlug(slug));
}

/** The HTML to serve at /p/<slug>; null when unknown or taken down. */
export async function getLivePageHtml(slug: string): Promise<string | null> {
  const [p] = await db
    .select({ html: hostedPages.html })
    .from(hostedPages)
    .where(and(eq(hostedPages.slug, slug), isNull(hostedPages.takenDownAt)))
    .limit(1);
  return p?.html ?? null;
}

/**
 * Drizzle's query errors embed the bound params, i.e. the page HTML. Rethrow a
 * content-free error so page content never reaches the logs.
 */
async function withoutParamsInErrors<T>(what: string, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    const cause = error instanceof Error ? (error.cause as { code?: string } | undefined) : undefined;
    throw new Error(`hosted_pages ${what} failed${cause?.code ? ` (pg ${cause.code})` : ""}`);
  }
}

/**
 * Inserts a page. Returns null when the slug is already taken (including by a
 * concurrent insert), so callers can say "taken" instead of erroring.
 */
export async function insertPage(v: {
  slug: string;
  title: string;
  description: string | null;
  html: string;
  sizeBytes: number;
  ownerEmail: string;
}): Promise<{ slug: string; sizeBytes: number; updatedAt: Date } | null> {
  const [row] = await withoutParamsInErrors("insert", () =>
    db
      .insert(hostedPages)
      .values(v)
      .onConflictDoNothing({ target: hostedPages.slug })
      .returning({ slug: hostedPages.slug, sizeBytes: hostedPages.sizeBytes, updatedAt: hostedPages.updatedAt }),
  );
  return row ?? null;
}

/** Replaces a page's HTML, only if `ownerEmail` still owns it. */
export async function replacePageHtml(
  id: string,
  ownerEmail: string,
  v: { html: string; sizeBytes: number; title?: string },
): Promise<{ slug: string; sizeBytes: number; updatedAt: Date } | null> {
  const [row] = await withoutParamsInErrors("replace", () =>
    db
      .update(hostedPages)
      .set({ html: v.html, sizeBytes: v.sizeBytes, ...(v.title ? { title: v.title } : {}), updatedAt: new Date() })
      .where(and(eq(hostedPages.id, id), eq(hostedPages.ownerEmail, ownerEmail)))
      .returning({ slug: hostedPages.slug, sizeBytes: hostedPages.sizeBytes, updatedAt: hostedPages.updatedAt }),
  );
  return row ?? null;
}
