/** Small pure helpers of the release-notes tab (no React): selection, row editing, links, labels. */
import type { ReleaseNotesContent } from "@/lib/release-notes/model";

export const releaseNotesBase = (movementBase: string): string => `${movementBase}/release-notes`;

/** The download link of a document: the final copy, or a given version. */
export function downloadHref(notesBase: string, noteId: string, rev?: number | null): string {
  return `${notesBase}/${encodeURIComponent(noteId)}/download${rev ? `?rev=${rev}` : ""}`;
}

/** Keys in the order of the list, restricted to what can still be selected. */
export function pruneSelection(selected: ReadonlySet<string>, available: readonly string[]): Set<string> {
  const ok = new Set(available);
  return new Set([...selected].filter((k) => ok.has(k)));
}

export function toggleKey(selected: ReadonlySet<string>, key: string): Set<string> {
  const next = new Set(selected);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  return next;
}

/** Move the row at `from` by `delta` (-1 up, +1 down); out-of-range moves return the list unchanged. */
export function moveRow<T>(rows: readonly T[], from: number, delta: -1 | 1): T[] {
  const to = from + delta;
  if (from < 0 || from >= rows.length || to < 0 || to >= rows.length) return [...rows];
  const next = [...rows];
  [next[from], next[to]] = [next[to], next[from]];
  return next;
}

export const removeRow = <T,>(rows: readonly T[], index: number): T[] => rows.filter((_, i) => i !== index);

export const blankFeature = (key = "") => ({ key, title: "", description: "" });
export const blankAlignment = (key = "") => ({ key, title: "", text: "" });

/** Whether the editor holds changes that are not saved yet. */
export function contentDirty(a: ReleaseNotesContent, b: ReleaseNotesContent): boolean {
  return JSON.stringify(a) !== JSON.stringify(b);
}



export function describeSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function versionLabel(rev: number, current: number, kind: "generated" | "edited"): string {
  return `Version ${rev}${rev === current ? " (final copy)" : ""} · ${kind === "edited" ? "edited" : "written by Flux"}`;
}
