import { z } from "npm:zod@3.25.76";

// What whoami answers: the portal user the request acts as.
export const WhoamiOutput = z.object({
  id: z.string(),
  email: z.string(),
  role: z.string().nullable(),
  customerId: z.string().nullable(),
});

export type WhoamiOutput = z.infer<typeof WhoamiOutput>;
