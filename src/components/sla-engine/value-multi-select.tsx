"use client";

import { useState } from "react";
import { RiArrowDownSLine, RiCheckLine, RiCloseLine } from "@remixicon/react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from "@/components/ui/command";
import { cn } from "@/lib/utils";

// Multi-value picker for "is any of" SLA conditions. Shadcn's combobox
// pattern (Popover + Command) with visible checkboxes: the trigger looks like
// the neighbouring field/operator selects, the list stays open while you
// toggle, and order never shifts under the cursor.

const MAX_CHIPS = 3;
const SEARCH_THRESHOLD = 7;

type Props = {
  options: string[];
  value: string[];
  onChange: (next: string[]) => void;
  /** Stored values that aren't valid options; shown in red so they can be removed. */
  invalid?: string[];
  placeholder?: string;
  /** Noun for the search box and empty state, e.g. "status". */
  noun?: string;
  className?: string;
};

export function ValueMultiSelect({
  options,
  value,
  onChange,
  invalid = [],
  placeholder = "Select values…",
  noun = "value",
  className,
}: Props) {
  const [open, setOpen] = useState(false);
  const selected = new Set(value);
  const disabled = options.length === 0 && invalid.length === 0;

  function toggle(v: string) {
    // Keep the options' order in the stored value, not click order, so the
    // rule summary reads the same way as the list.
    const next = selected.has(v) ? value.filter((x) => x !== v) : [...value, v];
    const order = [...invalid, ...options];
    onChange(next.sort((a, b) => order.indexOf(a) - order.indexOf(b)));
  }

  const shown = value.slice(0, MAX_CHIPS);
  const hidden = value.length - shown.length;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild disabled={disabled}>
        <button
          type="button"
          aria-invalid={invalid.length > 0 || undefined}
          className={cn(
            "flex min-h-7 w-full items-center gap-1 rounded-md border border-input bg-input/20 py-0.5 pr-1.5 pl-1 text-left text-xs outline-none transition-colors",
            "hover:bg-input/40 focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30 dark:bg-input/30",
            "aria-invalid:border-destructive disabled:cursor-not-allowed disabled:opacity-50",
            open && "border-ring ring-2 ring-ring/30",
            className
          )}
        >
          <span className="flex min-w-0 flex-1 flex-wrap items-center gap-1">
            {value.length === 0 ? (
              <span className="px-1 text-muted-foreground">
                {disabled ? "No values synced" : placeholder}
              </span>
            ) : (
              <>
                {shown.map((v) => (
                  <Chip key={v} label={v} invalid={invalid.includes(v)} onRemove={() => toggle(v)} />
                ))}
                {hidden > 0 && (
                  <span className="px-1 text-[11px] text-muted-foreground">+{hidden} more</span>
                )}
              </>
            )}
          </span>
          <RiArrowDownSLine
            className={cn(
              "size-3.5 shrink-0 text-muted-foreground transition-transform duration-150",
              open && "rotate-180"
            )}
          />
        </button>
      </PopoverTrigger>

      <PopoverContent
        align="start"
        className="w-(--radix-popover-trigger-width) min-w-56 gap-0 p-0"
      >
        <Command>
          {options.length > SEARCH_THRESHOLD && <CommandInput placeholder={`Search ${noun}…`} />}
          <CommandList>
            <CommandEmpty>No {noun} found.</CommandEmpty>

            {invalid.length > 0 && (
              <>
                <CommandGroup heading="Not in Jira — remove these">
                  {invalid.map((v) => (
                    <Option key={`invalid-${v}`} label={v} checked={selected.has(v)} invalid onSelect={() => toggle(v)} />
                  ))}
                </CommandGroup>
                <CommandSeparator />
              </>
            )}

            <CommandGroup>
              {options.map((v) => (
                <Option key={v} label={v} checked={selected.has(v)} onSelect={() => toggle(v)} />
              ))}
            </CommandGroup>
          </CommandList>

          <div className="flex items-center justify-between border-t border-border/60 px-2.5 py-1.5 text-[11px] text-muted-foreground">
            <span>{value.length === 0 ? "None selected" : `${value.length} selected`}</span>
            {value.length > 0 && (
              <button
                type="button"
                onClick={() => onChange([])}
                className="rounded px-1 font-medium text-foreground/70 transition-colors hover:text-foreground"
              >
                Clear
              </button>
            )}
          </div>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

function Chip({ label, invalid, onRemove }: { label: string; invalid: boolean; onRemove: () => void }) {
  return (
    <span
      className={cn(
        "inline-flex max-w-full items-center gap-0.5 rounded-sm py-0.5 pr-0.5 pl-1.5 text-[11px] leading-none font-medium",
        invalid
          ? "bg-destructive/10 text-destructive line-through decoration-destructive/50"
          : "bg-muted text-foreground"
      )}
    >
      <span className="truncate">{label}</span>
      {/* A span, not a button: the chip sits inside the trigger button. */}
      <span
        role="button"
        tabIndex={-1}
        aria-label={`Remove ${label}`}
        onPointerDown={(e) => {
          // Stop the popover from opening when removing a chip.
          e.preventDefault();
          e.stopPropagation();
        }}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          onRemove();
        }}
        className="rounded-sm p-0.5 text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground"
      >
        <RiCloseLine className="size-3" />
      </span>
    </span>
  );
}

function Option({
  label,
  checked,
  invalid = false,
  onSelect,
}: {
  label: string;
  checked: boolean;
  invalid?: boolean;
  onSelect: () => void;
}) {
  return (
    <CommandItem
      value={invalid ? `invalid:${label}` : label}
      keywords={[label]}
      onSelect={onSelect}
      // Hide CommandItem's own trailing check; the checkbox carries the state.
      className="[&>svg:last-child]:hidden"
    >
      <span
        aria-hidden
        className={cn(
          "flex size-3.5 shrink-0 items-center justify-center rounded-[4px] border transition-colors",
          checked ? "border-primary bg-primary text-primary-foreground" : "border-input bg-background"
        )}
      >
        {checked && <RiCheckLine className="size-3" />}
      </span>
      <span className={cn("truncate", invalid && "text-destructive")}>{label}</span>
    </CommandItem>
  );
}
