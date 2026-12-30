"use client";

import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";
import { FIELD_CLASSES } from "./field-classes";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "./dropdown-menu";

// The tick's place in the menu item, drawn as a checkbox.
const CHECKBOX_ITEM =
  "smalltext [&>span:first-child]:h-4 [&>span:first-child]:w-4 [&>span:first-child]:rounded-sm [&>span:first-child]:border [&>span:first-child]:border-primary [&[data-state=checked]>span:first-child]:bg-primary [&[data-state=checked]>span:first-child]:text-primary-foreground";

// A filter dropdown with a checkbox per option; it looks like a Select and
// stays open while picking. Nothing picked = everything shown.
export function MultiSelectFilter({
  label,
  allLabel,
  noun,
  options,
  selected,
  onChange,
  className,
}: Readonly<{
  // For screen readers: "Filter by type".
  label: string;
  // "All types"
  allLabel: string;
  // Plural, for the count: "types" → "2 types".
  noun: string;
  options: { key: string; label: string }[];
  selected: string[];
  onChange: (keys: string[]) => void;
  className?: string;
}>) {
  let text = allLabel;
  if (selected.length === 1) text = options.find((o) => o.key === selected[0])?.label ?? selected[0]!;
  if (selected.length > 1) text = `${selected.length} ${noun}`;

  const toggle = (key: string) =>
    onChange(selected.includes(key) ? selected.filter((k) => k !== key) : [...selected, key]);

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={`${label}: ${text}`}
        className={cn(
          "flex h-9 w-full items-center justify-between gap-2 rounded-md border border-input px-3 py-2 text-left smalltext shadow-sm focus:outline-none focus-visible:border-primary data-[state=open]:border-primary",
          FIELD_CLASSES,
          className,
        )}
      >
        <span className="truncate">{text}</span>
        <ChevronDown className="h-4 w-4 shrink-0 opacity-50" aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        className="max-h-[min(20rem,var(--radix-dropdown-menu-content-available-height))] min-w-[var(--radix-dropdown-menu-trigger-width)] overflow-y-auto"
      >
        <DropdownMenuCheckboxItem
          className={CHECKBOX_ITEM}
          checked={selected.length === 0}
          onSelect={(e) => e.preventDefault()}
          onCheckedChange={() => onChange([])}
        >
          {allLabel}
        </DropdownMenuCheckboxItem>
        <DropdownMenuSeparator />
        {options.map((o) => (
          <DropdownMenuCheckboxItem
            key={o.key}
            className={CHECKBOX_ITEM}
            checked={selected.includes(o.key)}
            // Stays open, to pick several.
            onSelect={(e) => e.preventDefault()}
            onCheckedChange={() => toggle(o.key)}
          >
            {o.label}
          </DropdownMenuCheckboxItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
