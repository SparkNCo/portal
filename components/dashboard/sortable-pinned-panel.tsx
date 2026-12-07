"use client";

import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { GripVertical, Maximize2, Minimize2, Pin } from "lucide-react";

const actionButtonClass =
  "rounded-md border border-border/40 bg-background/80 p-1.5 text-muted-foreground hover:text-foreground hover:border-foreground/30 transition-colors";

export function SortablePinnedPanel({
  id,
  fullWidth,
  onToggleWidth,
  onUnpin,
  toolbarInside = false,
  readOnly = false,
  children,
}: Readonly<{
  // Stakeholders: no drag / width / unpin buttons (dragging only starts
  // from the grip, so without it the panel can't be moved either).
  readOnly?: boolean;
  id: string;
  fullWidth: boolean;
  onToggleWidth: () => void;
  onUnpin: () => void;
  // The buttons go inside the panel's own header, handed to `children` to
  // place (Build's ticket panels: next to "View all", in the same group —
  // see isBuildTicketPanel in lib/pinnable-panels.ts). No strip above it.
  toolbarInside?: boolean;
  children: React.ReactNode | ((toolbar: React.ReactNode) => React.ReactNode);
}>) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } =
    useSortable({ id });

  const toolbar = (
    <PinnedPanelToolbar
      inside={toolbarInside}
      fullWidth={fullWidth}
      onToggleWidth={onToggleWidth}
      onUnpin={onUnpin}
      dragHandleProps={{ ...attributes, ...listeners }}
    />
  );

  // The panel places the toolbar in its own header (toolbarInside); none for
  // stakeholders.
  const headerToolbar = toolbarInside && !readOnly ? toolbar : null;
  const content = typeof children === "function" ? children(headerToolbar) : children;

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={`relative ${fullWidth ? "md:col-span-2" : ""}`}
    >
      {/* Grouped in one toolbar so dragging, resizing and unpinning don't
          end up as separate floating buttons overlapping the panel title.
          Absolutely positioned, so it doesn't push panel content down on its
          own — the pt-12 wrapper below reserves the space instead. Inside
          the panel's header when it places it. */}
      {!readOnly && !toolbarInside && toolbar}
      <div className={toolbarInside || readOnly ? "" : "pt-12"}>
        {content}
      </div>
    </div>
  );
}

function PinnedPanelToolbar({
  inside,
  fullWidth,
  onToggleWidth,
  onUnpin,
  dragHandleProps,
}: Readonly<{
  inside: boolean;
  fullWidth: boolean;
  onToggleWidth: () => void;
  onUnpin: () => void;
  dragHandleProps: Record<string, unknown>;
}>) {
  return (
      <div className={inside ? "flex items-center gap-1.5" : "absolute top-3 right-3 z-10 flex items-center gap-1.5"}>
        <button
          type="button"
          {...dragHandleProps}
          title="Drag to reorder"
          className={`${actionButtonClass} cursor-grab touch-none active:cursor-grabbing`}
        >
          <GripVertical className="h-3.5 w-3.5" />
        </button>
        {/* Half ↔ full width. Ticket panels' "View all" (several rows) is
            their own button, next to the search. Toggling the width only does
            anything once the grid actually has 2 columns (md:col-span-2
            above) — hidden below that breakpoint, where it'd be a no-op. */}
        <button
          type="button"
          onClick={onToggleWidth}
          title={fullWidth ? "Shrink to half width" : "Expand to full width"}
          className={`hidden md:inline-block ${actionButtonClass}`}
        >
          {fullWidth ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
        </button>
        <button
          type="button"
          onClick={onUnpin}
          title="Unpin from Dashboard"
          className={actionButtonClass}
        >
          <Pin className="h-3.5 w-3.5 fill-current" />
        </button>
      </div>
  );
}
