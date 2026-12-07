"use client";

import { forwardRef, useEffect, useRef, useState } from "react";
import { Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

// How long after the last key the search applies: panels without matches hide
// (on Build), and shouldn't come and go with every letter.
const SEARCH_DELAY_MS = 200;

// One search for several ticket panels (Build page): what's typed, and what's applied once typing pauses.
export function useTicketSearch() {
  const [search, setSearch] = useState("");
  const [appliedSearch, setAppliedSearch] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setAppliedSearch(search.trim()), SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [search]);
  const inputRef = useRef<HTMLInputElement>(null);
  const clear = () => {
    setSearch("");
    setAppliedSearch("");
    inputRef.current?.focus();
  };
  return { search, setSearch, appliedSearch, clear, inputRef };
}

// The box itself: darker than the panels, edged in the raised surface color.
export const TicketSearchInput = forwardRef<
  HTMLInputElement,
  Readonly<{ value: string; onChange: (value: string) => void; className?: string }>
>(function TicketSearchInput({ value, onChange, className }, ref) {
  return (
    <div className={cn("relative w-full sm:w-72", className)}>
      <Search
        className="pointer-events-none absolute left-2.5 top-1/2 z-10 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
        aria-hidden="true"
      />
      <Input
        ref={ref}
        type="search"
        aria-label="Search every panel by title or issue code"
        placeholder="Search by title or code..."
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="h-8 pl-8 bg-secondary text-secondary-foreground dark:bg-background dark:text-foreground border-surface-raised smalltext shadow-none"
      />
    </div>
  );
});
