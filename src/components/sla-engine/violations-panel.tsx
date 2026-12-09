"use client";

import { useMemo, useState } from "react";
import { RiCheckLine, RiShieldLine } from "@remixicon/react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { SLA_ENVIRONMENTS, type SlaEnvironment } from "@/lib/sla/environment";
import { formatThreshold, formatRelativeTime } from "./helpers";
import type { SlaViolation } from "./index";

type Props = {
  violations: SlaViolation[];
  loading: boolean;
  onDismiss: (id: string) => Promise<void>;
};

const ALL_ENVS = "all";

export function ViolationsPanel({ violations: allViolations, loading, onDismiss }: Props) {
  const [envFilter, setEnvFilter] = useState<string>(ALL_ENVS);
  // Only offer environments that actually appear in the list.
  const envOptions = useMemo(
    () => SLA_ENVIRONMENTS.filter((e) => allViolations.some((v) => v.environment === e)),
    [allViolations]
  );
  const violations =
    envFilter === ALL_ENVS ? allViolations : allViolations.filter((v) => v.environment === envFilter);

  if (loading) {
    return (
      <div className="space-y-2">
        {[1, 2, 3].map((i) => (
          <div
            key={i}
            className="h-14 animate-pulse rounded-lg bg-zinc-100 dark:bg-zinc-800"
          />
        ))}
      </div>
    );
  }

  const filterBar = allViolations.length > 0 && (
    <div className="mb-3 flex items-center gap-2">
      <span className="text-xs text-zinc-500">Environment</span>
      <Select value={envFilter} onValueChange={setEnvFilter}>
        <SelectTrigger size="sm" className="h-7 w-40 text-xs">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL_ENVS} className="text-xs">
            All ({allViolations.length})
          </SelectItem>
          {envOptions.map((e) => (
            <SelectItem key={e} value={e} className="text-xs">
              {e} ({allViolations.filter((v) => v.environment === e).length})
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );

  if (allViolations.length === 0) {
    return (
      <div className="rounded-lg border border-dashed border-zinc-200 p-12 text-center dark:border-zinc-800">
        <RiShieldLine className="mx-auto mb-3 size-8 text-zinc-300 dark:text-zinc-600" />
        <p className="text-sm font-medium text-zinc-700 dark:text-zinc-300">
          No open violations
        </p>
        <p className="mt-1 text-xs text-zinc-400">
          All issues are currently within SLA thresholds.
        </p>
      </div>
    );
  }

  return (
    <div>
    {filterBar}
    <div className="overflow-hidden rounded-lg border border-zinc-200 dark:border-zinc-800">
      <table className="w-full text-xs">
        <thead>
          <tr className="border-b border-zinc-200 bg-zinc-50 dark:border-zinc-800 dark:bg-zinc-900">
            <th className="px-4 py-2.5 text-left font-medium text-zinc-500">
              Issue
            </th>
            <th className="px-4 py-2.5 text-left font-medium text-zinc-500">
              Environment
            </th>
            <th className="px-4 py-2.5 text-left font-medium text-zinc-500">
              Rule
            </th>
            <th className="px-4 py-2.5 text-left font-medium text-zinc-500">
              Exceeded by
            </th>
            <th className="px-4 py-2.5 text-left font-medium text-zinc-500">
              Violated
            </th>
            <th className="px-4 py-2.5 text-left font-medium text-zinc-500">
              Notification
            </th>
            <th className="px-4 py-2.5" />
          </tr>
        </thead>
        <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
          {violations.map((v) => (
            <ViolationRow key={v.id} violation={v} onDismiss={onDismiss} />
          ))}
          {violations.length === 0 && (
            <tr>
              <td colSpan={7} className="px-4 py-6 text-center text-zinc-400">
                No open violations in {envFilter}.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
    </div>
  );
}

function ViolationRow({
  violation: v,
  onDismiss,
}: {
  violation: SlaViolation;
  onDismiss: (id: string) => Promise<void>;
}) {
  const [dismissing, setDismissing] = useState(false);

  async function handleDismiss() {
    setDismissing(true);
    try {
      await onDismiss(v.id);
    } finally {
      setDismissing(false);
    }
  }

  const exceededHours =
    parseFloat(v.actualHours) - parseFloat(v.thresholdHoursSnapshot);

  return (
    <tr className="bg-white transition-colors hover:bg-zinc-50 dark:bg-zinc-950 dark:hover:bg-zinc-900">
      <td className="px-4 py-3">
        <span className="font-mono font-semibold text-zinc-900 dark:text-zinc-100">
          {v.issueKey}
        </span>
        <p className="mt-0.5 max-w-xs truncate text-zinc-400">
          {v.issueSummary}
        </p>
      </td>
      <td className="px-4 py-3">
        <EnvironmentPill env={v.environment} />
      </td>
      <td className="px-4 py-3 text-zinc-600 dark:text-zinc-400">
        {v.ruleName}
      </td>
      <td className="px-4 py-3">
        <span className="rounded-full bg-red-50 px-2 py-0.5 font-semibold text-red-600 dark:bg-red-900/20 dark:text-red-400">
          +{formatThreshold(exceededHours)}
        </span>
      </td>
      <td className="px-4 py-3 text-zinc-500">
        {formatRelativeTime(v.violatedAt)}
      </td>
      <td className="px-4 py-3">
        <NotificationPill status={v.notificationStatus} />
      </td>
      <td className="px-4 py-3">
        <Button
          variant="ghost"
          size="sm"
          onClick={handleDismiss}
          disabled={dismissing}
          title="Mark as resolved"
        >
          <RiCheckLine />
          {dismissing ? "Dismissing…" : "Dismiss"}
        </Button>
      </td>
    </tr>
  );
}

function NotificationPill({ status }: { status: string | null }) {
  if (!status || status === "pending") {
    return <span className="text-zinc-400">Pending</span>;
  }
  if (status === "sent") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 font-medium text-emerald-700 dark:bg-emerald-900/20 dark:text-emerald-400">
        <RiCheckLine className="size-2.5" />
        Sent
      </span>
    );
  }
  return (
    <span className={cn(
      "rounded-full bg-red-50 px-2 py-0.5 font-medium text-red-600",
      "dark:bg-red-900/20 dark:text-red-400"
    )}>
      Failed
    </span>
  );
}

const ENV_PILL_CLASS: Partial<Record<SlaEnvironment, string>> = {
  Production: "bg-red-50 text-red-700 dark:bg-red-900/20 dark:text-red-400",
  "Demo/Staging": "bg-violet-50 text-violet-700 dark:bg-violet-900/20 dark:text-violet-400",
  UAT: "bg-emerald-50 text-emerald-700 dark:bg-emerald-900/20 dark:text-emerald-400",
};

function EnvironmentPill({ env }: { env: SlaEnvironment }) {
  if (env === "Not set") return <span className="text-zinc-400">Not set</span>;
  return (
    <span
      className={cn(
        "whitespace-nowrap rounded-full px-2 py-0.5 font-medium",
        ENV_PILL_CLASS[env] ?? "bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400"
      )}
    >
      {env}
    </span>
  );
}
