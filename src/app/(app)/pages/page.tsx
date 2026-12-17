import { RiPagesLine } from "@remixicon/react";
import { formatDistanceToNow } from "date-fns";
import { requireAuth } from "@/lib/auth/server";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { Breadcrumb, BreadcrumbItem, BreadcrumbList, BreadcrumbPage } from "@/components/ui/breadcrumb";
import { NewPageButton } from "@/components/pages/new-page-button";
import { PageActions } from "@/components/pages/page-actions";
import { PagesControls } from "@/components/pages/pages-controls";
import { canEditPage, canModeratePages, canSeeAllPages, formatBytes, pagePath } from "@/lib/pages/core";
import { countMyPages, listPages } from "@/lib/pages/service";

export default async function PagesPage(props: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requireAuth();
  const sp = await props.searchParams;
  const str = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : "");

  // "Mine" is the default tab. Only superusers can switch to "All pages"; for
  // everyone else ?tab=all is ignored and the list stays their own pages.
  const seeAll = canSeeAllPages(user);
  const mine = !(seeAll && str("tab") === "all");
  const q = str("q").trim().slice(0, 200);
  const isAdmin = canModeratePages(user);

  const [mineCount, pages] = await Promise.all([
    countMyPages(user.id),
    listPages({ viewerId: user.id, viewerIsAdmin: isAdmin, q, mine }),
  ]);

  return (
    <div className="flex flex-col min-h-svh">
      <PageHeader actions={<NewPageButton />}>
        <Breadcrumb>
          <BreadcrumbList>
            <BreadcrumbItem>
              <BreadcrumbPage>Pages</BreadcrumbPage>
            </BreadcrumbItem>
          </BreadcrumbList>
        </Breadcrumb>
      </PageHeader>

      <main className="flex-1 space-y-6 p-6 lg:px-8">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-50">Pages</h1>
          <p className="max-w-xl text-sm text-zinc-500 dark:text-zinc-400">
            Single-file HTML pages shared by your colleagues: reports, dashboards, demos. Upload one and anyone
            signed in to Flux can open it at its link.
          </p>
        </div>

        <PagesControls mineCount={mineCount} canSeeAll={seeAll} />

        {pages.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-zinc-300 py-16 text-center dark:border-zinc-700">
            <RiPagesLine size={32} className="text-zinc-400" />
            <p className="text-sm text-zinc-500 dark:text-zinc-400">
              {q
                ? "No pages match that title."
                : mine
                  ? "You haven't published any pages yet."
                  : "No pages yet. Be the first to publish one."}
            </p>
            {!q && <NewPageButton variant="outline" />}
          </div>
        ) : (
          <ul className="divide-y divide-zinc-200 rounded-xl border border-zinc-200 bg-white dark:divide-zinc-800 dark:border-zinc-800 dark:bg-zinc-900">
            {pages.map((p) => {
              const takenDown = Boolean(p.takenDownAt);
              const isOwner = canEditPage(user, p);
              return (
                <li key={p.id} className="flex items-start gap-4 px-4 py-3">
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      {takenDown ? (
                        <span className="truncate text-sm font-medium text-zinc-500 dark:text-zinc-400">
                          {p.title}
                        </span>
                      ) : (
                        <a
                          href={pagePath(p.slug)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="truncate text-sm font-medium text-zinc-900 hover:underline dark:text-zinc-50"
                        >
                          {p.title}
                        </a>
                      )}
                      {takenDown && <Badge variant="destructive">Taken down</Badge>}
                      {isOwner && !mine && <Badge variant="secondary">Yours</Badge>}
                    </div>
                    {p.description && (
                      <p className="line-clamp-2 text-xs text-zinc-600 dark:text-zinc-400">{p.description}</p>
                    )}
                    <p className="flex flex-wrap gap-x-2 text-xs text-zinc-500 dark:text-zinc-400">
                      <span className="font-mono">{pagePath(p.slug)}</span>
                      <span aria-hidden>·</span>
                      <span title={p.ownerEmail}>{p.ownerName}</span>
                      <span aria-hidden>·</span>
                      <span title={p.updatedAt.toISOString()}>
                        Updated {formatDistanceToNow(p.updatedAt, { addSuffix: true })}
                      </span>
                      <span aria-hidden>·</span>
                      <span className="tabular-nums">{formatBytes(p.sizeBytes)}</span>
                    </p>
                  </div>
                  <PageActions
                    page={{ id: p.id, slug: p.slug, title: p.title, description: p.description, takenDown }}
                    isOwner={isOwner}
                    isAdmin={isAdmin}
                  />
                </li>
              );
            })}
          </ul>
        )}
      </main>
    </div>
  );
}
