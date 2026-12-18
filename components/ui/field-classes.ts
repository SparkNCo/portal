// Kept under components/ so Tailwind's content scan picks the classes up.

// SPA-769: form fields (Input, Textarea, SelectTrigger) are white with
// charcoal text in both looks (--field in app/globals.css), whatever
// background or text color a caller passes. `[html_&]:` makes the selector
// `html .field`, which outranks a plain `bg-*` / `text-*` utility, and
// tailwind-merge keeps it next to them (it's another variant). Light native
// controls (date picker icon, spinners) to match the white.
export const FIELD_CLASSES =
  "[html_&]:bg-field [html_&]:text-field-foreground [html_&]:placeholder:text-field-placeholder [color-scheme:light]";

// SPA-615: inline pickers shown as chips (suggested feature cards) are white
// with dark text in light mode, and unchanged in dark mode.
export const FIELD_LIGHT_CLASSES = "[.light_&]:bg-secondary [.light_&]:text-secondary-foreground";

// Dropdown lists in light mode: the white popover surface.
export const MENU_LIGHT_CLASSES = "[.light_&]:bg-popover [.light_&]:text-popover-foreground";
