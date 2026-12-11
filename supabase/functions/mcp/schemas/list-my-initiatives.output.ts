import { z } from "npm:zod@3.25.76";

// The initiatives (client projects) the caller can access. `name` is what
// tools take as their `initiative` argument (the customer's clientName);
// `ticketSystemId` is its linear_slug (the Linear initiative id or Jira
// project key), which tools also accept, null when no ticket system is set up.
export const ListMyInitiativesOutput = z.object({
  initiatives: z.array(
    z.object({
      name: z.string(),
      ticketSystemId: z.string().nullable(),
      isDefault: z.boolean(),
    }),
  ),
  defaultInitiative: z.string(),
});

export type ListMyInitiativesOutput = z.infer<typeof ListMyInitiativesOutput>;
