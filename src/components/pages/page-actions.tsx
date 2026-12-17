"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  RiArrowGoBackLine,
  RiDeleteBin2Line,
  RiEditLine,
  RiExternalLinkLine,
  RiFileUploadLine,
  RiLinkM,
  RiMore2Line,
  RiShieldLine,
} from "@remixicon/react";
import {
  deletePage,
  replacePageFile,
  restorePage,
  takeDownPage,
  updatePageDetails,
} from "@/app/(app)/pages/actions";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { DESCRIPTION_MAX, pagePath, TITLE_MAX } from "@/lib/pages/core";
import { HtmlFileField, SingleFileNote } from "./html-file-field";

type Props = {
  page: { id: string; slug: string; title: string; description: string | null; takenDown: boolean };
  isOwner: boolean;
  isAdmin: boolean;
};

type Open = null | "replace" | "details" | "takedown" | "delete";

export function PageActions({ page, isOwner, isAdmin }: Props) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [open, setOpen] = useState<Open>(null);
  const [hasFile, setHasFile] = useState(false);
  const [title, setTitle] = useState(page.title);
  const [description, setDescription] = useState(page.description ?? "");
  const path = pagePath(page.slug);

  function run(fn: () => Promise<{ error?: string }>, ok: string) {
    startTransition(async () => {
      const res = await fn();
      if (res.error) {
        toast.error(res.error);
        return;
      }
      toast.success(ok);
      setOpen(null);
      router.refresh();
    });
  }

  function copyLink() {
    navigator.clipboard.writeText(`${window.location.origin}${path}`).then(
      () => toast.success("Link copied"),
      () => toast.error("Couldn't copy the link"),
    );
  }

  const canDelete = isOwner || isAdmin;

  return (
    <div className="flex shrink-0 items-center gap-1">
      {!page.takenDown && (
        <Button asChild variant="ghost" size="icon" aria-label={`Open ${page.title} in a new tab`} title="Open">
          <a href={path} target="_blank" rel="noopener noreferrer">
            <RiExternalLinkLine />
          </a>
        </Button>
      )}
      <Button variant="ghost" size="icon" onClick={copyLink} aria-label="Copy link" title="Copy link">
        <RiLinkM />
      </Button>

      {(isOwner || isAdmin) && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" aria-label="More actions" disabled={pending}>
              <RiMore2Line />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {isOwner && (
              <>
                <DropdownMenuItem
                  onSelect={() => {
                    setHasFile(false);
                    setOpen("replace");
                  }}
                >
                  <RiFileUploadLine />
                  Replace HTML
                </DropdownMenuItem>
                <DropdownMenuItem
                  onSelect={() => {
                    setTitle(page.title);
                    setDescription(page.description ?? "");
                    setOpen("details");
                  }}
                >
                  <RiEditLine />
                  Edit title &amp; description
                </DropdownMenuItem>
              </>
            )}
            {isAdmin &&
              (page.takenDown ? (
                <DropdownMenuItem onSelect={() => run(() => restorePage(page.id), "Page restored")}>
                  <RiArrowGoBackLine />
                  Restore
                </DropdownMenuItem>
              ) : (
                <DropdownMenuItem onSelect={() => setOpen("takedown")}>
                  <RiShieldLine />
                  Take down
                </DropdownMenuItem>
              ))}
            {canDelete && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem variant="destructive" onSelect={() => setOpen("delete")}>
                  <RiDeleteBin2Line />
                  Delete
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      )}

      <Dialog open={open === "replace"} onOpenChange={(o) => setOpen(o ? "replace" : null)}>
        <DialogContent className="sm:max-w-lg">
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              const fd = new FormData(e.currentTarget);
              run(() => replacePageFile(page.id, fd), "Page updated");
            }}
          >
            <DialogHeader>
              <DialogTitle>Replace HTML</DialogTitle>
              <DialogDescription>
                Upload a new file for &ldquo;{page.title}&rdquo;. The link stays the same: {path}
              </DialogDescription>
            </DialogHeader>
            <HtmlFileField id={`replace-${page.id}`} label="New HTML file" onValidChange={setHasFile} />
            <SingleFileNote />
            <DialogFooter>
              <DialogClose asChild>
                <Button type="button" variant="outline">
                  Cancel
                </Button>
              </DialogClose>
              <Button type="submit" disabled={pending || !hasFile}>
                {pending ? "Uploading…" : "Replace"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={open === "details"} onOpenChange={(o) => setOpen(o ? "details" : null)}>
        <DialogContent className="sm:max-w-lg">
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              run(() => updatePageDetails(page.id, { title, description }), "Saved");
            }}
          >
            <DialogHeader>
              <DialogTitle>Edit page details</DialogTitle>
              <DialogDescription>The link ({path}) doesn&apos;t change.</DialogDescription>
            </DialogHeader>
            <div className="space-y-1.5">
              <Label htmlFor={`title-${page.id}`}>Title</Label>
              <Input
                id={`title-${page.id}`}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                maxLength={TITLE_MAX}
                required
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`description-${page.id}`}>
                Description <span className="font-normal text-zinc-500">(optional)</span>
              </Label>
              <Textarea
                id={`description-${page.id}`}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                maxLength={DESCRIPTION_MAX}
                rows={2}
              />
            </div>
            <DialogFooter>
              <DialogClose asChild>
                <Button type="button" variant="outline">
                  Cancel
                </Button>
              </DialogClose>
              <Button type="submit" disabled={pending || !title.trim()}>
                {pending ? "Saving…" : "Save"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <AlertDialog open={open === "takedown"} onOpenChange={(o) => setOpen(o ? "takedown" : null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Take down this page?</AlertDialogTitle>
            <AlertDialogDescription>
              Its link stops working for everyone until an admin restores it. Nothing is deleted, and the owner can
              still see it in their list.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault();
                run(() => takeDownPage(page.id), "Page taken down");
              }}
            >
              Take down
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={open === "delete"} onOpenChange={(o) => setOpen(o ? "delete" : null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this page?</AlertDialogTitle>
            <AlertDialogDescription>
              This permanently removes &ldquo;{page.title}&rdquo;. Its link stops working and the link name becomes
              free for anyone to reuse. This cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault();
                run(() => deletePage(page.id), "Page deleted");
              }}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
