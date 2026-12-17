"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { RiAddLine } from "@remixicon/react";
import { checkSlug, createPage } from "@/app/(app)/pages/actions";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  DESCRIPTION_MAX,
  pagePath,
  SLUG_MAX,
  suggestSlug,
  TITLE_MAX,
  validateSlug,
} from "@/lib/pages/core";
import { HtmlFileField, SingleFileNote } from "./html-file-field";

type SlugStatus = { state: "idle" | "checking" | "ok" | "error"; message?: string };

/** "New page": title, link name (suggested from the title), description and the HTML file. */
export function NewPageButton({ variant = "default" }: { variant?: "default" | "outline" }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const [title, setTitle] = useState("");
  const [slug, setSlug] = useState("");
  const [slugEdited, setSlugEdited] = useState(false);
  const [slugStatus, setSlugStatus] = useState<SlugStatus>({ state: "idle" });
  const [hasFile, setHasFile] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latest = useRef("");

  function reset() {
    setTitle("");
    setSlug("");
    setSlugEdited(false);
    setSlugStatus({ state: "idle" });
    setHasFile(false);
    setError(null);
    if (timer.current) clearTimeout(timer.current);
  }

  /** Validates locally at once, then checks availability on the server (debounced). */
  function onSlugChanged(next: string) {
    setSlug(next);
    latest.current = next;
    if (timer.current) clearTimeout(timer.current);
    if (!next) {
      setSlugStatus({ state: "idle" });
      return;
    }
    const local = validateSlug(next);
    if (!local.ok) {
      setSlugStatus({ state: "error", message: local.error });
      return;
    }
    setSlugStatus({ state: "checking" });
    timer.current = setTimeout(async () => {
      const res = await checkSlug(next);
      if (latest.current !== next) return;
      setSlugStatus(res.ok ? { state: "ok" } : { state: "error", message: res.error });
    }, 350);
  }

  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    setError(null);
    startTransition(async () => {
      const res = await createPage({}, fd);
      if (res.error || !res.slug) {
        setError(res.error ?? "Could not create the page. Please try again.");
        return;
      }
      const path = pagePath(res.slug);
      toast.success("Page published", {
        action: { label: "Open", onClick: () => window.open(path, "_blank", "noopener,noreferrer") },
      });
      setOpen(false);
      reset();
      router.refresh();
    });
  }

  const canSubmit = Boolean(title.trim()) && slugStatus.state === "ok" && hasFile && !pending;

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) reset();
      }}
    >
      <DialogTrigger asChild>
        <Button type="button" variant={variant} size="lg">
          <RiAddLine />
          New page
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <form onSubmit={onSubmit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>New page</DialogTitle>
            <DialogDescription>
              Upload one HTML file. Anyone signed in to Flux can open it at its link.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-1.5">
            <Label htmlFor="new-page-title">Title</Label>
            <Input
              id="new-page-title"
              name="title"
              value={title}
              onChange={(e) => {
                setTitle(e.target.value);
                if (!slugEdited) onSlugChanged(suggestSlug(e.target.value));
              }}
              maxLength={TITLE_MAX}
              placeholder="e.g. Quarterly planning"
              autoComplete="off"
              autoFocus
              required
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="new-page-slug">Link</Label>
            <div className="flex items-center gap-1.5">
              <span className="shrink-0 font-mono text-xs text-zinc-500 dark:text-zinc-400">/p/</span>
              <Input
                id="new-page-slug"
                name="slug"
                value={slug}
                onChange={(e) => {
                  setSlugEdited(true);
                  onSlugChanged(e.target.value.toLowerCase());
                }}
                maxLength={SLUG_MAX}
                placeholder="quarterly-planning"
                autoComplete="off"
                spellCheck={false}
                className="font-mono"
                required
                aria-invalid={slugStatus.state === "error" ? true : undefined}
                aria-describedby="new-page-slug-status"
              />
            </div>
            <p
              id="new-page-slug-status"
              className={
                slugStatus.state === "error" ? "text-xs text-destructive" : "text-xs text-zinc-500 dark:text-zinc-400"
              }
            >
              {slugStatus.state === "checking"
                ? "Checking…"
                : slugStatus.state === "ok"
                  ? "Available. The link can't be changed later."
                  : slugStatus.state === "error"
                    ? slugStatus.message
                    : "Lowercase letters, numbers and hyphens. The link can't be changed later."}
            </p>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="new-page-description">
              Description <span className="font-normal text-zinc-500">(optional)</span>
            </Label>
            <Textarea
              id="new-page-description"
              name="description"
              maxLength={DESCRIPTION_MAX}
              rows={2}
              placeholder="What is this page for?"
            />
          </div>

          <HtmlFileField id="new-page-file" onValidChange={setHasFile} />
          <SingleFileNote />

          {error && <p className="text-xs text-destructive">{error}</p>}

          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="outline">
                Cancel
              </Button>
            </DialogClose>
            <Button type="submit" disabled={!canSubmit}>
              {pending ? "Publishing…" : "Publish"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
