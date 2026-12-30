"use client"

import * as React from "react"
import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react"

import { cn, formatDay, localDay } from "@/lib/utils"
import { todayIso } from "@/lib/releases"
import { FIELD_CLASSES } from "./field-classes"
import { Popover, PopoverContent, PopoverTrigger } from "./popover"

// A date field with the project's colors: the browser's own calendar
// (<input type="date">) can't be styled. Days are YYYY-MM-DD strings, like the
// native input's value.

const addDays = (day: string, count: number): string => {
  const date = localDay(day)
  date.setDate(date.getDate() + count)
  return todayIso(date)
}

// The same day of another month, or its last one (Jan 31 → Feb 28).
const addMonths = (day: string, count: number): string => {
  const date = localDay(day)
  const lastDay = new Date(date.getFullYear(), date.getMonth() + count + 1, 0).getDate()
  return todayIso(new Date(date.getFullYear(), date.getMonth() + count, Math.min(date.getDate(), lastDay)))
}

// The weeks of the day's month, Sunday first; null before and after it.
function monthWeeks(day: string): (string | null)[][] {
  const first = localDay(`${day.slice(0, 7)}-01`)
  const daysInMonth = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate()
  const weeks = Math.ceil((first.getDay() + daysInMonth) / 7)
  return Array.from({ length: weeks }, (_, week) =>
    Array.from({ length: 7 }, (_, weekday) => {
      const date = week * 7 + weekday - first.getDay() + 1
      return date < 1 || date > daysInMonth ? null : `${day.slice(0, 7)}-${String(date).padStart(2, "0")}`
    }),
  )
}

const longDay = (day: string) =>
  localDay(day).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric", year: "numeric" })

// Jan 4, 2026 is a Sunday.
const WEEKDAYS = Array.from({ length: 7 }, (_, i) => new Date(2026, 0, 4 + i))

// What each key moves the focused day by.
function dayForKey(key: string, day: string): string | null {
  switch (key) {
    case "ArrowLeft": return addDays(day, -1)
    case "ArrowRight": return addDays(day, 1)
    case "ArrowUp": return addDays(day, -7)
    case "ArrowDown": return addDays(day, 7)
    case "Home": return addDays(day, -localDay(day).getDay())
    case "End": return addDays(day, 6 - localDay(day).getDay())
    case "PageUp": return addMonths(day, -1)
    case "PageDown": return addMonths(day, 1)
    default: return null
  }
}

const NAV_BUTTON =
  "flex h-8 w-8 items-center justify-center rounded-md transition-colors hover:bg-popover-foreground/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:pointer-events-none disabled:opacity-30"

export function DatePicker({
  id,
  value,
  onChange,
  min,
  disabled,
  placeholder = "Pick a date",
  className,
  "aria-labelledby": labelledBy,
  "aria-describedby": describedBy,
}: Readonly<{
  id?: string
  // "" when there's none
  value: string
  onChange: (day: string) => void
  // The first day that can be picked.
  min?: string
  disabled?: boolean
  placeholder?: string
  className?: string
  // The label's id; the field's own text (the date) is read after it.
  "aria-labelledby"?: string
  "aria-describedby"?: string
}>) {
  const ownId = React.useId()
  const triggerId = id ?? ownId
  const monthId = `${ownId}-month`
  const today = todayIso()
  const notBeforeMin = (day: string) => (min && day < min ? min : day)

  const [open, setOpen] = React.useState(false)
  // The day the keyboard is on; its month is the one shown.
  const [focusedDay, setFocusedDay] = React.useState(() => notBeforeMin(value || today))
  const gridRef = React.useRef<HTMLTableElement>(null)
  const moveFocusRef = React.useRef(false)
  const focusDay = () => gridRef.current?.querySelector<HTMLButtonElement>('button[tabindex="0"]')?.focus()

  // Only after a key: the month arrows keep the focus on themselves.
  React.useEffect(() => {
    if (!moveFocusRef.current) return
    moveFocusRef.current = false
    focusDay()
  }, [focusedDay])

  const handleOpenChange = (next: boolean) => {
    if (next) setFocusedDay(notBeforeMin(value || today))
    setOpen(next)
  }

  const handleKeyDown = (event: React.KeyboardEvent) => {
    const target = dayForKey(event.key, focusedDay)
    if (!target) return
    event.preventDefault()
    const day = notBeforeMin(target)
    if (day === focusedDay) return
    moveFocusRef.current = true
    setFocusedDay(day)
  }

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>
        <button
          type="button"
          id={triggerId}
          disabled={disabled}
          aria-labelledby={labelledBy ? `${labelledBy} ${triggerId}` : undefined}
          aria-describedby={describedBy}
          className={cn(
            "flex h-9 w-full items-center gap-2 rounded-md border border-input px-3 py-1 text-left text-sm shadow-sm transition-colors hover:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:cursor-not-allowed disabled:opacity-50 data-[state=open]:border-primary",
            FIELD_CLASSES,
            className,
          )}
        >
          <CalendarDays className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
          <span className={cn("truncate", !value && "text-field-placeholder")}>{value ? formatDay(value) : placeholder}</span>
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-auto p-3"
        aria-label="Choose a date"
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          focusDay()
        }}
      >
        <div className="mb-2 flex items-center justify-between">
          <button
            type="button"
            className={NAV_BUTTON}
            aria-label="Previous month"
            disabled={!!min && focusedDay.slice(0, 7) <= min.slice(0, 7)}
            onClick={() => setFocusedDay(notBeforeMin(addMonths(focusedDay, -1)))}
          >
            <ChevronLeft className="h-4 w-4" aria-hidden="true" />
          </button>
          <span id={monthId} aria-live="polite" className="text-sm font-semibold first-letter:uppercase">
            {localDay(focusedDay).toLocaleDateString(undefined, { month: "long", year: "numeric" })}
          </span>
          <button
            type="button"
            className={NAV_BUTTON}
            aria-label="Next month"
            onClick={() => setFocusedDay(addMonths(focusedDay, 1))}
          >
            <ChevronRight className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
        <table ref={gridRef} role="grid" aria-labelledby={monthId} onKeyDown={handleKeyDown}>
          <thead>
            <tr>
              {WEEKDAYS.map((date) => (
                <th
                  key={date.getDay()}
                  scope="col"
                  abbr={date.toLocaleDateString(undefined, { weekday: "long" })}
                  className="h-8 w-9 text-center text-xs font-medium capitalize text-popover-foreground/60"
                >
                  {date.toLocaleDateString(undefined, { weekday: "short" }).slice(0, 2)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {monthWeeks(focusedDay).map((week, index) => (
              <tr key={index}>
                {week.map((day, weekday) => (
                  <td key={weekday} className="p-0.5 text-center" aria-selected={day ? day === value : undefined}>
                    {day && (
                      <button
                        type="button"
                        tabIndex={day === focusedDay ? 0 : -1}
                        disabled={!!min && day < min}
                        aria-label={longDay(day)}
                        aria-current={day === today ? "date" : undefined}
                        onClick={() => {
                          onChange(day)
                          setOpen(false)
                        }}
                        className={cn(
                          "h-8 w-8 rounded-md text-sm tabular-nums transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-1 focus-visible:ring-offset-popover disabled:pointer-events-none disabled:opacity-30",
                          day === value
                            ? "bg-primary font-semibold text-primary-foreground"
                            : "hover:bg-popover-foreground/10",
                          day === today && day !== value && "font-semibold ring-1 ring-inset ring-primary",
                        )}
                      >
                        {Number(day.slice(8))}
                      </button>
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </PopoverContent>
    </Popover>
  )
}
