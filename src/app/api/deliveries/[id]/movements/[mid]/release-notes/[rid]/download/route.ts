import { NextRequest, NextResponse } from "next/server";
import { authActor, badIds, run } from "@/lib/movement/service/http";
import { MovementError } from "@/lib/movement/service/types";
import { DOCX_CONTENT_TYPE, getStore, StorageNotConfiguredError } from "@/lib/storage";
import { getReleaseNoteFile } from "@/lib/release-notes/service";
import { parseRev } from "@/lib/release-notes/rev";

type Params = { params: Promise<{ id: string; mid: string; rid: string }> };

/**
 * The .docx of a version (`?rev=`, default the final copy). Same access as viewing the movement. With S3 this redirects to a presigned link that
 * lives two minutes (minted per click); the local dev store streams the bytes.
 */
export async function GET(req: NextRequest, { params }: Params) {
  await authActor();
  const { id, mid, rid } = await params;
  const bad = badIds({ id, mid, rid });
  if (bad) return bad;
  return run(async () => {
    const file = await getReleaseNoteFile(id, mid, rid, parseRev(req.nextUrl.searchParams.get("rev")));
    try {
      const dl = await getStore().download(file.key, file.fileName, DOCX_CONTENT_TYPE);
      if (dl.kind === "redirect") return NextResponse.redirect(dl.url, 302);
      return new NextResponse(new Uint8Array(dl.body), {
        headers: {
          "Content-Type": DOCX_CONTENT_TYPE,
          "Content-Disposition": `attachment; filename="${file.fileName.replace(/[^A-Za-z0-9._-]+/g, "_")}"`,
          "Cache-Control": "private, no-store",
        },
      });
    } catch (err) {
      if (err instanceof StorageNotConfiguredError) throw new MovementError(503, "File storage is not configured on this server", "storage_unavailable");
      console.error("[release-notes] download failed:", err instanceof Error ? err.message.slice(0, 200) : "error");
      throw new MovementError(503, "Could not fetch the file", "storage_unavailable");
    }
  });
}
