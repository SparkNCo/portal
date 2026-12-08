import { z } from "npm:zod@3.25.76";

// What whoami answers: the portal user the request acts as, and the
// initiative tools use when none is named.
export const WhoamiOutput = z.object({
  id: z.string(),
  email: z.string(),
  role: z.enum(["customer", "stakeholder"]),
  defaultInitiative: z.string(),
});

export type WhoamiOutput = z.infer<typeof WhoamiOutput>;
