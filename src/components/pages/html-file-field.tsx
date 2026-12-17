"use client";

import { useState } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatBytes, PAGE_MAX_LABEL, validateHtmlFileMeta } from "@/lib/pages/core";

/**
 * File picker for a page's HTML (form field name "file"). Checks the name,
 * type and size before upload; the server re-checks everything.
 */
export function HtmlFileField({
  id,
  label = "HTML file",
  onValidChange,
}: {
  id: string;
  label?: string;
  onValidChange: (valid: boolean) => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);

  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        name="file"
        type="file"
        accept=".html,.htm,text/html"
        required
        aria-invalid={error ? true : undefined}
        aria-describedby={`${id}-hint`}
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (!file) {
            setError(null);
            setPicked(null);
            onValidChange(false);
            return;
          }
          const check = validateHtmlFileMeta(file);
          if (!check.ok) {
            setError(check.error);
            setPicked(null);
            e.target.value = "";
            onValidChange(false);
            return;
          }
          setError(null);
          setPicked(`${file.name} · ${formatBytes(file.size)}`);
          onValidChange(true);
        }}
      />
      <p id={`${id}-hint`} className={error ? "text-xs text-destructive" : "text-xs text-zinc-500 dark:text-zinc-400"}>
        {error ?? picked ?? `.html or .htm, UTF-8, up to ${PAGE_MAX_LABEL}.`}
      </p>
    </div>
  );
}

/** What a hosted page can and can't do; shown wherever HTML is uploaded. */
export function SingleFileNote() {
  return (
    <p className="rounded-md border border-zinc-200 bg-zinc-50 px-3 py-2 text-xs text-zinc-600 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-400">
      Pages must be a single self-contained file. Inline CSS, scripts and images, or load them from full https://
      URLs; relative links to other files won&apos;t load. Pages run sandboxed, so they can&apos;t use cookies or
      localStorage, or act on Flux as the viewer.
    </p>
  );
}
