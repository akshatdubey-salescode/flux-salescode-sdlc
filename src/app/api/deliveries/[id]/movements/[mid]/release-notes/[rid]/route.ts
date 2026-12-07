import { NextRequest, NextResponse } from "next/server";
import { authActor, badIds, readJson, run } from "@/lib/movement/service/http";
import { parseRev } from "@/lib/release-notes/rev";
import { deleteReleaseNote, getReleaseNote, saveReleaseNoteEdit } from "@/lib/release-notes/service";

type Params = { params: Promise<{ id: string; mid: string; rid: string }> };

/** An edited content is bigger than the usual movement body (up to 200 rows of text; a script with 3 bytes per character can reach 1.6 MB). */
const MAX_EDIT_BYTES = 2 * 1024 * 1024;

/** One document with its versions and the content of one version (`?rev=`, default the final copy). */
export async function GET(req: NextRequest, { params }: Params) {
  await authActor();
  const { id, mid, rid } = await params;
  const bad = badIds({ id, mid, rid });
  if (bad) return bad;
  return run(async () => NextResponse.json(await getReleaseNote(id, mid, rid, parseRev(req.nextUrl.searchParams.get("rev")))));
}

/** Save an edited copy as the next version (delivery managers): `{ content, baseRev }` (baseRev = the version the edit started from; 409 when a newer one was saved meanwhile). Earlier versions stay downloadable. */
export async function PUT(req: NextRequest, { params }: Params) {
  const actor = await authActor();
  const { id, mid, rid } = await params;
  const bad = badIds({ id, mid, rid });
  if (bad) return bad;
  return run(async () => {
    const body = await readJson(req, true, MAX_EDIT_BYTES);
    const note = await saveReleaseNoteEdit(id, mid, rid, body.content, body.baseRev, actor);
    return NextResponse.json({ note, downloadUrl: `/api/deliveries/${id}/movements/${mid}/release-notes/${rid}/download` });
  });
}

/** Delete the document with every version and file (delivery managers). Leaves one audit row. */
export async function DELETE(_req: NextRequest, { params }: Params) {
  const actor = await authActor();
  const { id, mid, rid } = await params;
  const bad = badIds({ id, mid, rid });
  if (bad) return bad;
  return run(async () => NextResponse.json(await deleteReleaseNote(id, mid, rid, actor)));
}
