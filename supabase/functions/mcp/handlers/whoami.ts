import { WhoamiInput } from "../schemas/whoami.input.ts";
import type { WhoamiOutput } from "../schemas/whoami.output.ts";
import type { ToolDefinition } from "../tools.ts";

// Proves the round trip (SPA-619): the client reaches the server, the token
// resolves to a portal user (SPA-620/621), and a tool answers.
export const whoami: ToolDefinition<typeof WhoamiInput> = {
  name: "whoami",
  title: "Who am I",
  description:
    "The portal user this connection acts as: id, email, role (customer or stakeholder) and the initiative used when none is named.",
  roles: ["customer", "stakeholder"],
  inputSchema: WhoamiInput,
  handler: async (_input, { caller }): Promise<WhoamiOutput> => ({
    id: caller.id,
    email: caller.email,
    role: caller.role,
    defaultInitiative: caller.defaultInitiative.name,
  }),
};
