import { z } from "npm:zod@3.25.76";

// list_my_initiatives takes no arguments; unknown ones are refused.
export const ListMyInitiativesInput = z.object({}).strict();
