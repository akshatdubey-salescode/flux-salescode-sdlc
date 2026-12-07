import { NextRequest, NextResponse } from "next/server";
import { authActor, badIds, readJson, run } from "@/lib/movement/service/http";
import { MovementError } from "@/lib/movement/service/types";
import { createReleaseNote, listReleaseNotes } from "@/lib/release-notes/service";

type Params = { params: Promise<{ id: string; mid: string }> };

// Writing a document reads Jira text, may ask the AI (given up after 55 s in total; calls still running then are not cancelled) and stores a file.
export const maxDuration = 120;

/** The release-notes documents of a movement (newest first, with their versions) and the Jiras a new document can be made from. Same access as viewing the movement. */
export async function GET(_req: NextRequest, { params }: Params) {
  await authActor();
  const { id, mid } = await params;
  const bad = badIds({ id, mid });
  if (bad) return bad;
  return run(async () => NextResponse.json(await listReleaseNotes(id, mid)));
}

/** Generate a new document from the chosen Jiras (delivery managers): `{ keys: string[], label? }`. Everything is written by Flux; edit it afterwards with PUT on the document. */
export async function POST(req: NextRequest, { params }: Params) {
  const actor = await authActor();
  const { id, mid } = await params;
  const bad = badIds({ id, mid });
  if (bad) return bad;
  return run(async () => {
    const body = await readJson(req);
    if (!Array.isArray(body.keys) || !body.keys.every((k) => typeof k === "string")) throw new MovementError(400, "keys must be a list of Jira keys", "bad_request");
    const { note, notice } = await createReleaseNote(id, mid, { keys: body.keys as string[], label: body.label }, actor);
    return NextResponse.json({ note, notice, downloadUrl: `/api/deliveries/${id}/movements/${mid}/release-notes/${note.id}/download` }, { status: 201 });
  });
}
