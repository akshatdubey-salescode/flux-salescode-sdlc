import { NextResponse, connection } from "next/server";
import { revalidatePath } from "next/cache";
import { authenticateApiToken } from "@/lib/auth/api-token";
import {
  isAcceptedHtmlContentType,
  PAGE_MAX_BYTES,
  PAGE_MAX_LABEL,
  tokenWriteDecision,
  validateHtmlBytes,
  validateSlug,
  validateTitle,
} from "@/lib/pages/core";
import { getPageMetaBySlug, insertPage, pageUrl, PAGES_PATH, replacePageHtml } from "@/lib/pages/service";

// PUT /api/v1/pages/<slug>?title=…  — create or replace a hosted page (`pages:write`).
// Body: the raw HTML file (Content-Type: text/html). Pages created here belong
// to the superuser who minted the token; existing pages can only be replaced
// when that same person owns them.
// Docs: src/lib/external-api/docs/pages-write.ts.

function jsonError(status: number, error: string, message: string) {
  return NextResponse.json({ error, message }, { status });
}

export async function PUT(request: Request, { params }: { params: Promise<{ slug: string }> }) {
  await connection();
  try {
    const auth = await authenticateApiToken(request, "pages:write");
    if (!auth.ok) return auth.response;

    const { slug: rawSlug } = await params;
    let decoded = "";
    try {
      decoded = decodeURIComponent(rawSlug);
    } catch {
      // falls through to the slug check
    }
    const slug = validateSlug(decoded);
    if (!slug.ok) return jsonError(400, "bad_request", slug.error);

    const url = new URL(request.url);
    const rawTitle = url.searchParams.get("title");
    let title: string | undefined;
    if (rawTitle !== null) {
      const t = validateTitle(rawTitle);
      if (!t.ok) return jsonError(400, "bad_request", t.error);
      title = t.value;
    }

    if (!isAcceptedHtmlContentType(request.headers.get("content-type"))) {
      return jsonError(415, "unsupported_media_type", "Send the page as 'Content-Type: text/html' (UTF-8).");
    }
    const declared = Number(request.headers.get("content-length") ?? "");
    if (Number.isFinite(declared) && declared > PAGE_MAX_BYTES) {
      return jsonError(413, "payload_too_large", `Pages are limited to ${PAGE_MAX_LABEL}.`);
    }

    const existing = await getPageMetaBySlug(slug.value);
    const decision = tokenWriteDecision(auth.token.createdBy, existing);
    if (!decision.ok) return jsonError(decision.status, "forbidden", decision.message);
    const owner = auth.token.createdBy!;

    const bytes = new Uint8Array(await request.arrayBuffer());
    if (bytes.byteLength > PAGE_MAX_BYTES) {
      return jsonError(413, "payload_too_large", `Pages are limited to ${PAGE_MAX_LABEL}.`);
    }
    const checked = validateHtmlBytes(bytes);
    if (!checked.ok) return jsonError(400, "bad_request", checked.error);

    let row: { slug: string; sizeBytes: number; updatedAt: Date } | null;
    let status = 200;
    if (decision.action === "replace") {
      row = await replacePageHtml(existing!.id, owner, { ...checked.value, title });
    } else {
      row = await insertPage({
        slug: slug.value,
        title: title ?? slug.value,
        description: null,
        html: checked.value.html,
        sizeBytes: checked.value.sizeBytes,
        ownerEmail: owner,
      });
      status = 201;
    }
    // Lost a race with another writer (created by someone else, or deleted/re-owned).
    if (!row) return jsonError(409, "conflict", "The page changed while uploading. Try again.");

    revalidatePath(PAGES_PATH);
    return NextResponse.json(
      {
        slug: row.slug,
        url: pageUrl(row.slug, url.origin),
        sizeBytes: row.sizeBytes,
        updatedAt: row.updatedAt.toISOString(),
        live: !existing?.takenDownAt,
      },
      { status },
    );
  } catch (error) {
    // Never log the request, headers or body: they carry the bearer token and page content.
    console.error("v1 pages put error:", error instanceof Error ? error.message : error);
    return jsonError(500, "internal_error", "Something went wrong. Try again later.");
  }
}
