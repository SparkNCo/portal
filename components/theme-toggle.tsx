"use client";

// SPA-615: switches between the dark look (default) and light mode, in the
// sidebar under the user's email. next-themes keeps the choice in
// localStorage and sets the class on <html> (see app/globals.css → html.light).

import { useEffect, useState } from "react";
import { useTheme } from "next-themes";
import { Moon, Sun } from "lucide-react";

export function ThemeToggle({ className = "" }: Readonly<{ className?: string }>) {
  const { resolvedTheme, setTheme } = useTheme();
  // The theme is only known in the browser: render the button once mounted,
  // or the server's label could differ from the client's.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  if (!mounted) return <div className={`h-9 ${className}`} aria-hidden="true" />;

  const isLight = resolvedTheme === "light";
  const Icon = isLight ? Moon : Sun;
  return (
    <button
      type="button"
      onClick={() => setTheme(isLight ? "dark" : "light")}
      className={`flex w-full items-center gap-2 rounded-md px-3 py-2 smalltext text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-foreground ${className}`}
    >
      <Icon className="h-4 w-4" aria-hidden="true" />
      {isLight ? "Dark mode" : "Light mode"}
    </button>
  );
}
