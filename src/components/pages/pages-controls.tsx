"use client";

import { useEffect, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { RiSearchLine } from "@remixicon/react";
import { Input } from "@/components/ui/input";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";

export function PagesControls({ mineCount, canSeeAll }: { mineCount: number; canSeeAll: boolean }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const tab = canSeeAll && params.get("tab") === "all" ? "all" : "mine";
  const [q, setQ] = useState(params.get("q") ?? "");

  function update(patch: Record<string, string | null>) {
    const next = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(patch)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    const qs = next.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  }

  // Debounced search-as-you-type.
  useEffect(() => {
    const current = params.get("q") ?? "";
    if (q.trim() === current) return;
    const t = setTimeout(() => update({ q: q.trim() || null }), 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);

  return (
    <div className="flex flex-wrap items-center gap-3 border-b border-zinc-200 pb-4 dark:border-zinc-800">
      {canSeeAll && (
        <Tabs value={tab} onValueChange={(v) => update({ tab: v === "all" ? "all" : null })}>
          <TabsList>
            <TabsTrigger value="mine" className="gap-1.5">
              Mine
              {mineCount > 0 && (
                <span className="rounded-full bg-zinc-200 px-1.5 text-[10px] font-semibold leading-4 tabular-nums text-zinc-600 dark:bg-zinc-700 dark:text-zinc-300">
                  {mineCount}
                </span>
            )}
          </TabsTrigger>
          <TabsTrigger value="all">All pages</TabsTrigger>
        </TabsList>
      </Tabs>
      )}
      <div className="relative w-full sm:ml-auto sm:w-72">
        <RiSearchLine size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-zinc-400" />
        <Input
          type="search"
          aria-label="Search pages by title"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search by title"
          className="pl-8"
        />
      </div>
    </div>
  );
}
