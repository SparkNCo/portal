import { z } from "npm:zod@3.25.76";

// whoami takes no arguments; unknown ones are refused rather than ignored.
export const WhoamiInput = z.object({}).strict();
