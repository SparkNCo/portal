// SPA-615: form fields (inputs, textareas, select triggers, inline pickers)
// are white with dark text in light mode, and unchanged in dark mode.
// Kept under components/ so Tailwind's content scan picks the classes up.
export const FIELD_LIGHT_CLASSES = "[.light_&]:bg-secondary [.light_&]:text-secondary-foreground";

// Dropdown lists in light mode: the white popover surface.
export const MENU_LIGHT_CLASSES = "[.light_&]:bg-popover [.light_&]:text-popover-foreground";
