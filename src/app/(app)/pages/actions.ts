"use server";

import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";
import { requireAuth } from "@/lib/auth/server";
import { db } from "@/lib/db";
import { hostedPages } from "@/lib/db/schema";
import { isValidUuid } from "@/lib/validation";
import {
  canDeletePage,
  canEditPage,
  canModeratePages,
  validateDescription,
  validateHtmlBytes,
  validateHtmlFileMeta,
  validateSlug,
  validateTitle,
} from "@/lib/pages/core";
import { getPageMeta, insertPage, isSlugTaken, PAGES_PATH, replacePageHtml } from "@/lib/pages/service";

type Result = { error?: string };

function bust() {
  revalidatePath(PAGES_PATH);
}

/** Reads and validates the uploaded HTML file from a form. */
async function readHtmlUpload(
  formData: FormData,
): Promise<{ ok: true; html: string; sizeBytes: number } | { ok: false; error: string }> {
  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) return { ok: false, error: "Choose an HTML file to upload." };
  const meta = validateHtmlFileMeta(file);
  if (!meta.ok) return meta;
  const checked = validateHtmlBytes(new Uint8Array(await file.arrayBuffer()));
  if (!checked.ok) return checked;
  return { ok: true, ...checked.value };
}

/** Live availability check for the New page dialog. */
export async function checkSlug(raw: string): Promise<{ ok: boolean; slug?: string; error?: string }> {
  await requireAuth();
  const v = validateSlug(raw);
  if (!v.ok) return { ok: false, error: v.error };
  if (await isSlugTaken(v.value)) return { ok: false, slug: v.value, error: "That link name is taken." };
  return { ok: true, slug: v.value };
}

export async function createPage(_prev: Result & { slug?: string }, formData: FormData): Promise<Result & { slug?: string }> {
  const user = await requireAuth();
  const title = validateTitle(String(formData.get("title") ?? ""));
  if (!title.ok) return { error: title.error };
  const slug = validateSlug(String(formData.get("slug") ?? ""));
  if (!slug.ok) return { error: slug.error };
  const description = validateDescription(String(formData.get("description") ?? ""));
  if (!description.ok) return { error: description.error };
  const upload = await readHtmlUpload(formData);
  if (!upload.ok) return { error: upload.error };

  const row = await insertPage({
    slug: slug.value,
    title: title.value,
    description: description.value,
    html: upload.html,
    sizeBytes: upload.sizeBytes,
    ownerEmail: user.id,
  });
  if (!row) return { error: "That link name is taken. Pick another." };
  bust();
  return { slug: row.slug };
}

/** Owner only: new HTML, same link. */
export async function replacePageFile(id: string, formData: FormData): Promise<Result> {
  const user = await requireAuth();
  if (!isValidUuid(id)) return { error: "Page not found." };
  const page = await getPageMeta(id);
  if (!page || !canEditPage(user, page)) return { error: "Page not found." };
  const upload = await readHtmlUpload(formData);
  if (!upload.ok) return { error: upload.error };
  const row = await replacePageHtml(id, page.ownerEmail, upload);
  if (!row) return { error: "Page not found." };
  bust();
  return {};
}

/** Owner only. The slug (link) never changes. */
export async function updatePageDetails(id: string, input: { title: string; description: string }): Promise<Result> {
  const user = await requireAuth();
  if (!isValidUuid(id)) return { error: "Page not found." };
  const page = await getPageMeta(id);
  if (!page || !canEditPage(user, page)) return { error: "Page not found." };
  const title = validateTitle(input.title);
  if (!title.ok) return { error: title.error };
  const description = validateDescription(input.description);
  if (!description.ok) return { error: description.error };
  await db
    .update(hostedPages)
    .set({ title: title.value, description: description.value, updatedAt: new Date() })
    .where(eq(hostedPages.id, id));
  bust();
  return {};
}

/** Owner or admin. Frees the link name. */
export async function deletePage(id: string): Promise<Result> {
  const user = await requireAuth();
  if (!isValidUuid(id)) return { error: "Page not found." };
  const page = await getPageMeta(id);
  if (!page || !canDeletePage(user, page)) return { error: "Page not found." };
  await db.delete(hostedPages).where(eq(hostedPages.id, id));
  bust();
  return {};
}

/** Admin take-down: the link 404s until restored. Nothing is deleted. */
export async function takeDownPage(id: string): Promise<Result> {
  const user = await requireAuth();
  if (!canModeratePages(user)) return { error: "Only admins can take down a page." };
  if (!isValidUuid(id)) return { error: "Page not found." };
  const page = await getPageMeta(id);
  if (!page) return { error: "Page not found." };
  await db
    .update(hostedPages)
    .set({ takenDownAt: new Date(), takenDownBy: user.id })
    .where(eq(hostedPages.id, id));
  bust();
  return {};
}

export async function restorePage(id: string): Promise<Result> {
  const user = await requireAuth();
  if (!canModeratePages(user)) return { error: "Only admins can restore a page." };
  if (!isValidUuid(id)) return { error: "Page not found." };
  const page = await getPageMeta(id);
  if (!page) return { error: "Page not found." };
  await db.update(hostedPages).set({ takenDownAt: null, takenDownBy: null }).where(eq(hostedPages.id, id));
  bust();
  return {};
}
