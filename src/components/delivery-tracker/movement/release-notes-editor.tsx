"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { RiAddLine, RiArrowDownLine, RiArrowUpLine, RiDeleteBinLine } from "@remixicon/react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { normalizeContent, RELEASE_NOTES_LIMITS, type ReleaseAlignment, type ReleaseFeature, type ReleaseNotesContent } from "@/lib/release-notes/model";
import { blankAlignment, blankFeature, contentDirty, moveRow, removeRow } from "./release-notes-logic";

const L = RELEASE_NOTES_LIMITS;

function Field({ label, children, id }: { label: string; children: React.ReactNode; id: string }) {
  return (
    <div className="space-y-0.5">
      <label htmlFor={id} className="text-[11px] font-medium text-muted-foreground">
        {label}
      </label>
      {children}
    </div>
  );
}

function RowTools({ index, count, onMove, onRemove, what }: { index: number; count: number; onMove: (d: -1 | 1) => void; onRemove: () => void; what: string }) {
  return (
    <div className="flex shrink-0 gap-0.5">
      <Button type="button" variant="ghost" size="icon" className="size-6" disabled={index === 0} onClick={() => onMove(-1)} aria-label={`Move ${what} up`}>
        <RiArrowUpLine className="size-3.5" />
      </Button>
      <Button type="button" variant="ghost" size="icon" className="size-6" disabled={index === count - 1} onClick={() => onMove(1)} aria-label={`Move ${what} down`}>
        <RiArrowDownLine className="size-3.5" />
      </Button>
      <Button type="button" variant="ghost" size="icon" className="size-6 text-destructive" onClick={onRemove} aria-label={`Remove ${what}`}>
        <RiDeleteBinLine className="size-3.5" />
      </Button>
    </div>
  );
}

/**
 * Edit the content of a generated document and save it as the next version (the final copy). Everything starts filled by Flux; nothing here is
 * required to get a document. Validation is the server's own `normalizeContent`, shown before saving.
 */
export function ReleaseNotesEditor({
  initial,
  versionLabel,
  saving,
  error,
  onSave,
  onCancel,
  onDirtyChange,
}: {
  initial: ReleaseNotesContent;
  versionLabel: string;
  saving: boolean;
  error: string | null;
  onSave: (content: ReleaseNotesContent) => void;
  onCancel: () => void;
  /** Told whenever the editor holds unsaved changes (the tab warns before they are lost). */
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const [c, setC] = useState<ReleaseNotesContent>(initial);
  const dirty = contentDirty(initial, c);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);
  useEffect(() => {
    // The editor opens above the list: bring it into view and put the cursor in the first field.
    root.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    root.current?.querySelector<HTMLInputElement>("input")?.focus({ preventScroll: true });
  }, []);
  const problem = useMemo(() => {
    const r = normalizeContent(c);
    return r.ok ? null : r.error;
  }, [c]);
  const set = <K extends keyof ReleaseNotesContent>(k: K, v: ReleaseNotesContent[K]) => setC((p) => ({ ...p, [k]: v }));
  const setFeature = (i: number, patch: Partial<ReleaseFeature>) => set("features", c.features.map((f, j) => (j === i ? { ...f, ...patch } : f)));
  const setAlign = (i: number, patch: Partial<ReleaseAlignment>) => set("alignment", c.alignment.map((a, j) => (j === i ? { ...a, ...patch } : a)));

  return (
    <div ref={root} className="space-y-4 rounded-lg border border-border p-3" data-testid="release-notes-editor">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-sm font-semibold">Edit release notes</h3>
        <span className="text-[11px] text-muted-foreground">Starting from {versionLabel}. Saving makes a new version, the final copy; earlier versions stay.</span>
      </div>

      <div className="grid gap-2 sm:grid-cols-2">
        <Field label="Title on the cover" id="rn-cover">
          <Input id="rn-cover" value={c.coverTitle} maxLength={L.fieldMax} onChange={(e) => set("coverTitle", e.target.value)} />
        </Field>
        <Field label="Company name" id="rn-company">
          <Input id="rn-company" value={c.companyName} maxLength={L.fieldMax} onChange={(e) => set("companyName", e.target.value)} />
        </Field>
        <Field label="Android version" id="rn-android">
          <Input id="rn-android" value={c.androidVersion} maxLength={L.fieldMax} onChange={(e) => set("androidVersion", e.target.value)} />
        </Field>
        <Field label="iOS version" id="rn-ios">
          <Input id="rn-ios" value={c.iosVersion} maxLength={L.fieldMax} onChange={(e) => set("iosVersion", e.target.value)} />
        </Field>
        <Field label="Release date" id="rn-date">
          <Input id="rn-date" type="date" value={c.releaseDate} onChange={(e) => set("releaseDate", e.target.value)} />
        </Field>
      </div>

      <section className="space-y-1.5" aria-label="Overview">
        <div className="flex items-center gap-2">
          <h4 className="text-xs font-semibold">1. Overview</h4>
          <Button type="button" variant="outline" size="sm" className="ml-auto h-6 text-[11px]" disabled={c.overview.length >= L.maxOverview} onClick={() => set("overview", [...c.overview, ""])}>
            <RiAddLine className="size-3" /> Paragraph
          </Button>
        </div>
        {c.overview.map((p, i) => (
          <div key={i} className="flex items-start gap-1">
            <Textarea value={p} rows={3} maxLength={L.overviewMax} aria-label={`Overview paragraph ${i + 1}`} className="min-h-0 text-xs" onChange={(e) => set("overview", c.overview.map((x, j) => (j === i ? e.target.value : x)))} />
            <RowTools index={i} count={c.overview.length} what={`paragraph ${i + 1}`} onMove={(d) => set("overview", moveRow(c.overview, i, d))} onRemove={() => set("overview", removeRow(c.overview, i))} />
          </div>
        ))}
      </section>

      <section className="space-y-1.5" aria-label="What's new">
        <div className="flex items-center gap-2">
          <h4 className="text-xs font-semibold">2. What&apos;s New ({c.features.length})</h4>
          <Button type="button" variant="outline" size="sm" className="ml-auto h-6 text-[11px]" disabled={c.features.length >= L.maxFeatures} onClick={() => set("features", [...c.features, blankFeature()])}>
            <RiAddLine className="size-3" /> Feature
          </Button>
        </div>
        {c.features.map((f, i) => (
          <div key={i} className="grid gap-1 rounded-md border border-border p-2 sm:grid-cols-[7rem_1fr_auto]" data-testid={`release-notes-feature-${i}`}>
            <Input value={f.key} maxLength={L.keyMax} placeholder="Ticket ID" aria-label={`Feature ${i + 1} ticket ID`} className="h-8 text-xs" onChange={(e) => setFeature(i, { key: e.target.value })} />
            <div className="space-y-1">
              <Input value={f.title} maxLength={L.titleMax} placeholder="Title (bold)" aria-label={`Feature ${i + 1} title`} className="h-8 text-xs" onChange={(e) => setFeature(i, { title: e.target.value })} />
              <Textarea value={f.description} rows={2} maxLength={L.textMax} placeholder="Description" aria-label={`Feature ${i + 1} description`} className="min-h-0 text-xs" onChange={(e) => setFeature(i, { description: e.target.value })} />
            </div>
            <RowTools index={i} count={c.features.length} what={`feature ${i + 1}`} onMove={(d) => set("features", moveRow(c.features, i, d))} onRemove={() => set("features", removeRow(c.features, i))} />
          </div>
        ))}
      </section>

      <section className="space-y-1.5" aria-label="Alignment points">
        <div className="flex items-center gap-2">
          <h4 className="text-xs font-semibold">3. Alignment Points ({c.alignment.length})</h4>
          <Button type="button" variant="outline" size="sm" className="ml-auto h-6 text-[11px]" disabled={c.alignment.length >= L.maxAlignment} onClick={() => set("alignment", [...c.alignment, blankAlignment()])}>
            <RiAddLine className="size-3" /> Alignment point
          </Button>
        </div>
        {c.alignment.length === 0 && <p className="text-[11px] text-muted-foreground">None. The file will say there are no alignment points.</p>}
        {c.alignment.map((a, i) => (
          <div key={i} className="grid gap-1 rounded-md border border-border p-2 sm:grid-cols-[7rem_1fr_auto]" data-testid={`release-notes-alignment-${i}`}>
            <Input value={a.key} maxLength={L.keyMax} placeholder="Ticket ID" aria-label={`Alignment point ${i + 1} ticket ID`} className="h-8 text-xs" onChange={(e) => setAlign(i, { key: e.target.value })} />
            <div className="space-y-1">
              <Input value={a.title} maxLength={L.titleMax} placeholder="Title (bold, optional)" aria-label={`Alignment point ${i + 1} title`} className="h-8 text-xs" onChange={(e) => setAlign(i, { title: e.target.value })} />
              <Textarea value={a.text} rows={2} maxLength={L.textMax} placeholder="Text" aria-label={`Alignment point ${i + 1} text`} className="min-h-0 text-xs" onChange={(e) => setAlign(i, { text: e.target.value })} />
            </div>
            <RowTools index={i} count={c.alignment.length} what={`alignment point ${i + 1}`} onMove={(d) => set("alignment", moveRow(c.alignment, i, d))} onRemove={() => set("alignment", removeRow(c.alignment, i))} />
          </div>
        ))}
      </section>

      {(problem || error) && (
        <p role="alert" className="text-xs text-destructive" data-testid="release-notes-editor-error">
          {error ?? problem}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" disabled={saving || !dirty || !!problem} onClick={() => onSave(c)} data-testid="release-notes-save">
          {saving ? "Saving…" : "Save as final copy"}
        </Button>
        <Button type="button" variant="outline" size="sm" disabled={saving} onClick={onCancel} data-testid="release-notes-cancel">
          {dirty ? "Discard changes" : "Close"}
        </Button>
      </div>
    </div>
  );
}
