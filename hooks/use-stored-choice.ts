import { useEffect, useState } from "react";

// A small per-browser preference (falls back to `initial` when storage is
// unavailable or holds something unexpected).
export function useStoredChoice<T extends string>(key: string, initial: T, allowed: readonly T[]) {
  const [value, setValue] = useState<T>(initial);
  useEffect(() => {
    try {
      const stored = localStorage.getItem(key) as T | null;
      if (stored && allowed.includes(stored)) setValue(stored);
    } catch {
      // Storage unavailable — keep the default.
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const update = (next: T) => {
    setValue(next);
    try {
      localStorage.setItem(key, next);
    } catch {
      // Not remembered, still applied.
    }
  };
  return [value, update] as const;
}
