import { MovementError } from "@/lib/movement/service/types";

/** `?rev=` of a release-notes route: null = the final copy, else a version number. */
export function parseRev(v: string | null): number | null {
  if (v === null || v === "") return null;
  const n = /^\d{1,4}$/.test(v) ? Number(v) : NaN;
  if (!Number.isInteger(n) || n < 1 || n > 1000) throw new MovementError(400, "rev must be a version number", "bad_request");
  return n;
}
