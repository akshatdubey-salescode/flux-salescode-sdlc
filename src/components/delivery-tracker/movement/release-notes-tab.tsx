"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { RiDownload2Line, RiFileCopyLine, RiLoader4Line, RiPencilLine, RiRepeatLine, RiDeleteBinLine } from "@remixicon/react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import type { ReleaseNotesContent } from "@/lib/release-notes/model";
import type { ReleaseNoteView } from "@/lib/release-notes/service";
import { api } from "./api";
import { ReleaseNotesEditor } from "./release-notes-editor";
import { describeSize, downloadHref, pruneSelection, toggleKey, versionLabel } from "./release-notes-logic";

interface ListResponse {
  notes: ReleaseNoteView[];
  /** Every Jira of the movement; `approved` = ticked and not blocked (selected by default). */
  jiras: Array<{ key: string; summary: string; approved: boolean; note: string }>;
}
interface NoteResponse {
  note: ReleaseNoteView;
  revision: { rev: number; kind: "generated" | "edited" };
  content: ReleaseNotesContent;
}

const GENERATE_TIMEOUT_MS = 130_000;
const when = (iso: string): string => (iso ? new Date(iso).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) : "");

/**
 * The release notes of a movement: pick Jiras, Flux writes the whole document, download it; open a document to edit the generated copy into the
 * final copy; every earlier document and version stays downloadable. Presentational over three calls (list, generate, edit/delete).
 */
export function ReleaseNotesTab({ notesBase, isManager, active }: { notesBase: string; isManager: boolean; active: boolean }) {
  // The tab stays mounted when another tab is shown (so an open editor keeps its changes); it loads when it is first shown.
  const [started, setStarted] = useState(active);
  const dirtyRef = useRef(false);
  const [data, setData] = useState<ListResponse | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [label, setLabel] = useState("");
  const [generating, setGenerating] = useState(false);
  const [genError, setGenError] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ note: ReleaseNoteView; rev: number; kind: "generated" | "edited"; content: ReleaseNotesContent } | null>(null);
  const [editError, setEditError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [openingId, setOpeningId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<ReleaseNoteView | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);

  const load = useCallback(
    async (initial: boolean) => {
      const r = await api<ListResponse>(notesBase, { timeoutMs: 20_000, fallbackError: "Could not load the release notes" });
      if (r.aborted) return;
      if (!r.ok || !r.data) {
        setLoadError(r.error ?? "Could not load the release notes");
        return;
      }
      setLoadError(null);
      setData(r.data);
      // First load: only the approved Jiras are selected. Later loads keep the user's selection (minus Jiras that are gone).
      setSelected((prev) => (initial ? new Set(r.data!.jiras.filter((j) => j.approved).map((j) => j.key)) : pruneSelection(prev, r.data!.jiras.map((j) => j.key))));
    },
    [notesBase]
  );

  useEffect(() => {
    if (active) queueMicrotask(() => setStarted(true));
  }, [active]);
  useEffect(() => {
    if (started) queueMicrotask(() => void load(true));
  }, [started, load]);
  // Unsaved edits: warn before the page is closed or reloaded.
  useEffect(() => {
    const onUnload = (e: BeforeUnloadEvent) => {
      if (dirtyRef.current) e.preventDefault();
    };
    window.addEventListener("beforeunload", onUnload);
    return () => window.removeEventListener("beforeunload", onUnload);
  }, []);

  const keys = useMemo(() => data?.jiras.map((j) => j.key) ?? [], [data]);
  const approved = useMemo(() => data?.jiras.filter((j) => j.approved) ?? [], [data]);
  const others = useMemo(() => data?.jiras.filter((j) => !j.approved) ?? [], [data]);

  async function generate() {
    if (generating || selected.size === 0) return;
    setGenerating(true);
    setGenError(null);
    const r = await api<{ note: ReleaseNoteView; notice?: string; downloadUrl: string }>(notesBase, {
      method: "POST",
      body: { keys: keys.filter((k) => selected.has(k)), label: label.trim() || undefined },
      timeoutMs: GENERATE_TIMEOUT_MS,
      fallbackError: "Could not write the release notes",
    });
    setGenerating(false);
    if (!r.ok || !r.data) {
      setGenError(r.error ?? "Could not write the release notes");
      return;
    }
    setLabel("");
    toast.success("Release notes are ready", { description: r.data.note.label });
    if (r.data.notice) toast.warning("Some of the wording is plain text", { description: r.data.notice });
    await load(false);
  }

  async function openEditor(note: ReleaseNoteView) {
    if (dirtyRef.current && !window.confirm("You have unsaved changes in the open editor. Discard them and open this document?")) return;
    setOpeningId(note.id);
    setEditError(null);
    const r = await api<NoteResponse>(`${notesBase}/${encodeURIComponent(note.id)}`, { timeoutMs: 20_000, fallbackError: "Could not open the release notes" });
    setOpeningId(null);
    if (!r.ok || !r.data) {
      toast.error(r.error ?? "Could not open the release notes");
      return;
    }
    dirtyRef.current = false;
    setEditing({ note: r.data.note, rev: r.data.revision.rev, kind: r.data.revision.kind, content: r.data.content });
  }

  function closeEditor() {
    if (dirtyRef.current && !window.confirm("Discard your changes?")) return;
    dirtyRef.current = false;
    setEditing(null);
  }

  async function save(content: ReleaseNotesContent) {
    if (!editing || saving) return;
    setSaving(true);
    setEditError(null);
    const r = await api<{ note: ReleaseNoteView }>(`${notesBase}/${encodeURIComponent(editing.note.id)}`, { method: "PUT", body: { content, baseRev: editing.rev }, timeoutMs: 60_000, fallbackError: "Could not save the release notes" });
    setSaving(false);
    if (!r.ok || !r.data) {
      setEditError(r.error ?? "Could not save the release notes");
      if (r.status === 409) await load(false); // somebody saved a newer version: show it in the list
      return;
    }
    dirtyRef.current = false;
    toast.success(`Saved as version ${r.data.note.currentRevision}`, { description: "This is now the final copy." });
    setEditing(null);
    await load(false);
  }

  async function copyLink(n: ReleaseNoteView) {
    const url = `${window.location.origin}${downloadHref(notesBase, n.id)}`;
    try {
      await navigator.clipboard.writeText(url);
      toast.success("Link copied", { description: "Anyone with a Flux login who can see this movement can open it." });
    } catch {
      toast.error("Could not copy the link", { description: url });
    }
  }

  async function confirmDelete() {
    if (!deleting) return;
    setDeleteBusy(true);
    const r = await api<{ failedFiles: number }>(`${notesBase}/${encodeURIComponent(deleting.id)}`, { method: "DELETE", timeoutMs: 60_000, fallbackError: "Could not delete the release notes" });
    setDeleteBusy(false);
    if (!r.ok) {
      toast.error(r.error ?? "Could not delete the release notes");
      return;
    }
    toast.success("Release notes deleted", r.data?.failedFiles ? { description: `${r.data.failedFiles} file(s) could not be removed from storage and are recorded for clean-up.` } : undefined);
    setDeleting(null);
    if (editing?.note.id === deleting.id) {
      dirtyRef.current = false;
      setEditing(null);
    }
    await load(false);
  }

  if (loadError && !data) {
    return (
      <p role="alert" className="flex flex-wrap items-center gap-2 text-xs text-destructive" data-testid="release-notes-load-error">
        {loadError}
        <Button variant="outline" size="sm" className="h-6 text-[11px]" onClick={() => void load(true)}>
          Retry
        </Button>
      </p>
    );
  }
  if (!data) return <p className="text-xs text-muted-foreground">{started ? "Loading release notes…" : ""}</p>;

  return (
    <div className="space-y-4" data-testid="release-notes-tab">
      {loadError && (
        <p role="alert" className="flex flex-wrap items-center gap-2 text-xs text-destructive" data-testid="release-notes-refresh-error">
          The list could not be refreshed ({loadError}); what is shown may be out of date.
          <Button variant="outline" size="sm" className="h-6 text-[11px]" onClick={() => void load(false)}>
            Retry
          </Button>
        </p>
      )}
      <section className="space-y-2 rounded-lg border border-border p-3" aria-label="New release notes">
        <div>
          <h3 className="text-sm font-semibold">Create release notes</h3>
          <p className="text-[11px] text-muted-foreground">
            The Jiras approved for this deployment are selected. Tick any other Jira of this movement to include it too. Flux writes the whole document in the standard release-notes layout from the Jira text and the deployment records; you can edit the copy afterwards. A different selection makes a new document.
          </p>
        </div>
        {data.jiras.length === 0 ? (
          <p className="text-xs text-muted-foreground">This movement has no Jiras, so there is nothing to write release notes for.</p>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2 text-[11px]">
              <span className="font-medium" data-testid="release-notes-count">
                {selected.size} of {data.jiras.length} selected · {approved.length} approved
              </span>
              <Button type="button" variant="ghost" size="sm" className="h-6 px-1.5 text-[11px]" onClick={() => setSelected(new Set(approved.map((j) => j.key)))}>
                Approved only
              </Button>
              <Button type="button" variant="ghost" size="sm" className="h-6 px-1.5 text-[11px]" onClick={() => setSelected(new Set(keys))}>
                All
              </Button>
              <Button type="button" variant="ghost" size="sm" className="h-6 px-1.5 text-[11px]" onClick={() => setSelected(new Set())}>
                None
              </Button>
            </div>
            <div className="max-h-72 space-y-2 overflow-auto rounded-md border border-border p-1.5" data-testid="release-notes-picker">
              {[
                { title: `Approved for this deployment (${approved.length})`, list: approved, id: "approved" },
                { title: `Other Jiras of this movement (${others.length})`, list: others, id: "others" },
              ]
                .filter((g) => g.list.length > 0)
                .map((g) => (
                  <section key={g.id} aria-label={g.title}>
                    <h4 className="px-1 pb-0.5 text-[11px] font-semibold text-muted-foreground">{g.title}</h4>
                    <ul className="space-y-0.5">
                      {g.list.map((j) => (
                        <li key={j.key}>
                          <label className="flex cursor-pointer items-start gap-2 rounded px-1 py-0.5 text-xs hover:bg-muted/50">
                            <Checkbox checked={selected.has(j.key)} onCheckedChange={() => setSelected((s) => toggleKey(s, j.key))} aria-label={`Include ${j.key}`} className="mt-0.5" disabled={!isManager || generating} />
                            <span className="font-mono text-[11px]">{j.key}</span>
                            <span className="min-w-0 flex-1 break-words text-muted-foreground">
                              {j.summary}
                              {j.note && <span className="ml-1 text-[10px] italic"> ({j.note})</span>}
                            </span>
                          </label>
                        </li>
                      ))}
                    </ul>
                  </section>
                ))}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Input value={label} maxLength={120} placeholder="Name (optional), e.g. Release notes 7 Dec" aria-label="Name of the release notes" className="h-8 max-w-xs text-xs" disabled={!isManager || generating} onChange={(e) => setLabel(e.target.value)} />
              <Button type="button" size="sm" disabled={!isManager || generating || selected.size === 0} onClick={() => void generate()} data-testid="release-notes-generate">
                {generating ? (
                  <>
                    <RiLoader4Line className="size-3.5 animate-spin" /> Writing…
                  </>
                ) : (
                  "Generate release notes"
                )}
              </Button>
              {!isManager && <span className="text-[11px] text-muted-foreground">Only a delivery manager can create or edit release notes.</span>}
            </div>
            {generating && <p className="text-[11px] text-muted-foreground">Reading the Jiras and writing the document; this can take up to a minute.</p>}
            {genError && (
              <p role="alert" className="text-xs text-destructive" data-testid="release-notes-generate-error">
                {genError}
              </p>
            )}
          </>
        )}
      </section>

      {editing && (
        <ReleaseNotesEditor
          key={`${editing.note.id}:${editing.rev}`}
          initial={editing.content}
          versionLabel={versionLabel(editing.rev, editing.note.currentRevision, editing.kind).toLowerCase()}
          saving={saving}
          error={editError}
          onSave={(c) => void save(c)}
          onCancel={closeEditor}
          onDirtyChange={(d) => {
            dirtyRef.current = d;
          }}
        />
      )}

      <section className="space-y-2" aria-label="Release notes documents">
        <h3 className="text-sm font-semibold">Documents ({data.notes.length})</h3>
        {data.notes.length === 0 && <p className="text-xs text-muted-foreground">None yet. Every document you create stays here for later downloads.</p>}
        <ul className="space-y-2">
          {data.notes.map((n) => {
            const final = n.revisions[0];
            return (
              <li key={n.id} className="space-y-1.5 rounded-lg border border-border p-3" data-testid={`release-notes-doc-${n.id}`}>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-medium">{n.label}</span>
                  <span className="text-[11px] text-muted-foreground">
                    {n.jiraKeys.length} Jira{n.jiraKeys.length === 1 ? "" : "s"} · release date {n.releaseDate} · {n.revisions.length} version{n.revisions.length === 1 ? "" : "s"}
                  </span>
                </div>
                <p className="text-[11px] text-muted-foreground">
                  Created {when(n.createdAt)}
                  {n.createdByName ? ` by ${n.createdByName}` : ""}
                  {final && final.rev > 1 ? ` · final copy edited ${when(final.createdAt)}${final.createdByName ? ` by ${final.createdByName}` : ""}` : ""}
                </p>
                <p className="break-words text-[11px] text-muted-foreground">{n.jiraKeys.join(", ")}</p>
                <div className="flex flex-wrap items-center gap-1.5">
                  <Button asChild size="sm" className="h-7 text-[11px]">
                    <a href={downloadHref(notesBase, n.id)} data-testid={`release-notes-download-${n.id}`}>
                      <RiDownload2Line className="size-3.5" /> Download{final ? ` (${describeSize(final.sizeBytes)})` : ""}
                    </a>
                  </Button>
                  <Button type="button" variant="outline" size="sm" className="h-7 text-[11px]" onClick={() => void copyLink(n)}>
                    <RiFileCopyLine className="size-3.5" /> Copy link
                  </Button>
                  {isManager && (
                    <Button type="button" variant="outline" size="sm" className="h-7 text-[11px]" disabled={openingId === n.id} onClick={() => void openEditor(n)} data-testid={`release-notes-edit-${n.id}`}>
                      <RiPencilLine className="size-3.5" /> {openingId === n.id ? "Opening…" : "Edit"}
                    </Button>
                  )}
                  {isManager && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-7 text-[11px]"
                      onClick={() => {
                        setSelected(new Set(n.jiraKeys.filter((k) => keys.includes(k))));
                        setLabel("");
                        window.scrollTo({ top: 0, behavior: "smooth" });
                      }}
                    >
                      <RiRepeatLine className="size-3.5" /> Use these Jiras again
                    </Button>
                  )}
                  {isManager && (
                    <Button type="button" variant="ghost" size="sm" className="ml-auto h-7 text-[11px] text-destructive" onClick={() => setDeleting(n)} data-testid={`release-notes-delete-${n.id}`}>
                      <RiDeleteBinLine className="size-3.5" /> Delete
                    </Button>
                  )}
                </div>
                {n.revisions.length > 1 && (
                  <details className="text-[11px]">
                    <summary className="cursor-pointer text-muted-foreground">All versions ({n.revisions.length})</summary>
                    <ul className="mt-1 space-y-0.5">
                      {n.revisions.map((r) => (
                        <li key={r.rev} className="flex flex-wrap items-center gap-2">
                          <span>
                            {versionLabel(r.rev, n.currentRevision, r.kind)} · {when(r.createdAt)}
                            {r.createdByName ? ` · ${r.createdByName}` : ""}
                          </span>
                          <a className="text-primary underline-offset-2 hover:underline" href={downloadHref(notesBase, n.id, r.rev)}>
                            Download
                          </a>
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
              </li>
            );
          })}
        </ul>
      </section>

      <AlertDialog open={!!deleting} onOpenChange={(o) => !o && !deleteBusy && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete these release notes?</AlertDialogTitle>
            <AlertDialogDescription>
              {deleting ? `"${deleting.label}" and all ${deleting.revisions.length} version${deleting.revisions.length === 1 ? "" : "s"} of it, including the files, will be removed. This cannot be undone.` : ""}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleteBusy}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={deleteBusy}
              onClick={(e) => {
                e.preventDefault();
                void confirmDelete();
              }}
            >
              {deleteBusy ? "Deleting…" : "Delete"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
