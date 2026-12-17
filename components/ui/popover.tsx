"use client"

import * as React from "react"
import * as PopoverPrimitive from "@radix-ui/react-popover"

import { cn, POPOVER_ANIMATION_CLASSES } from "@/lib/utils"

const Popover = PopoverPrimitive.Root

const PopoverTrigger = PopoverPrimitive.Trigger

const PopoverAnchor = PopoverPrimitive.Anchor

const PopoverContent = React.forwardRef<
  React.ElementRef<typeof PopoverPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof PopoverPrimitive.Content>
>(({ className, align = "center", sideOffset = 4, onWheel, onTouchMove, ...props }, ref) => (
  <PopoverPrimitive.Portal>
    <PopoverPrimitive.Content
      ref={ref}
      align={align}
      sideOffset={sideOffset}
      // The popover is portaled to <body>, outside any open Dialog, and the
      // Dialog's scroll lock swallows wheel/touch scrolling outside itself —
      // so a long list inside a dropdown opened from a modal couldn't be
      // scrolled with the mouse. Stopping the events here keeps them from
      // reaching that lock (its listener is on the document).
      onWheel={(event) => {
        event.stopPropagation()
        onWheel?.(event)
      }}
      onTouchMove={(event) => {
        event.stopPropagation()
        onTouchMove?.(event)
      }}
      className={cn(
        "z-50 w-72 rounded-md border bg-popover p-4 text-popover-foreground shadow-md outline-none",
        POPOVER_ANIMATION_CLASSES,
        className
      )}
      {...props}
    />
  </PopoverPrimitive.Portal>
))
PopoverContent.displayName = PopoverPrimitive.Content.displayName

export { Popover, PopoverTrigger, PopoverContent, PopoverAnchor }
