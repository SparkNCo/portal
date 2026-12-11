import { ListMyInitiativesInput } from "../schemas/list-my-initiatives.input.ts";
import type { ListMyInitiativesOutput } from "../schemas/list-my-initiatives.output.ts";
import type { ToolDefinition } from "../tools.ts";

// The caller's initiatives (SPA-621): a customer's own, a stakeholder's
// assignments. Other tools take one of these names as `initiative`, and use
// the default when it's left out (tools.ts → initiativeFor).
export const listMyInitiatives: ToolDefinition<typeof ListMyInitiativesInput> = {
  name: "list_my_initiatives",
  title: "List my initiatives",
  description:
    "The initiatives (client projects) you can access in the portal, and which one is the default. Other tools take an initiative's name as their `initiative` argument; without it they use the default.",
  roles: ["customer", "stakeholder"],
  inputSchema: ListMyInitiativesInput,
  handler: async (_input, { caller }): Promise<ListMyInitiativesOutput> => ({
    initiatives: caller.initiatives.map((i) => ({
      name: i.name,
      ticketSystemId: i.linearSlug,
      isDefault: i.customerId === caller.defaultInitiative.customerId,
    })),
    defaultInitiative: caller.defaultInitiative.name,
  }),
};
