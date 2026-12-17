"use client"

import type { ReactNode } from "react";
import { Menu } from "lucide-react"
import { useSidebar } from "@/lib/sidebar-context";
import { NotificationBell } from "@/components/notifications/NotificationBell";
import { ApproveReleaseButton } from "@/components/roadmap/approve-release-button";

interface HeaderProps {
  title: string
  subtitle?: string
  /** Override the subtitle's default text-sm sizing for a specific page — e.g. "smalltext" for 16px. */
  subtitleClassName?: string
  /** Optional right-aligned slot for page-specific buttons (e.g. "Log Hours"). */
  actions?: ReactNode
}

export function Header({ title, subtitle, subtitleClassName, actions }: HeaderProps) {
  const { open } = useSidebar();

  return (
    <header className="sticky top-0 z-30 flex h-14 items-center gap-3 justify-between border-b border-border bg-background/95 backdrop-blur px-4 md:px-6">
      <div className="flex min-w-0 items-center gap-3">
        <button
          onClick={open}
          className="lg:hidden -ml-1 rounded-md p-1.5 text-muted-foreground hover:bg-background hover:text-primary"
          aria-label="Open menu"
        >
          <Menu className="h-5 w-5" />
        </button>
        <div className="flex min-w-0 items-baseline gap-3">
          <h1 className="truncate text-lg font-semibold text-foreground">{title}</h1>
          {subtitle && (
            <p className={`hidden sm:block ${subtitleClassName ?? "text-sm"} text-muted-foreground`}>{subtitle}</p>
          )}
        </div>
      </div>
      {/* Right side: "Approve Release" when a release is ready (SPA-771),
          the bell, then the page's own buttons (e.g. "New Project Request"
          on the Dashboard). */}
      <div className="flex shrink-0 items-center gap-2">
        <ApproveReleaseButton />
        <NotificationBell />
        {actions}
      </div>
    </header>
  )
}
