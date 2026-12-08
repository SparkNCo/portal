import { WhoamiInput } from "../schemas/whoami.input.ts";
import type { WhoamiOutput } from "../schemas/whoami.output.ts";
import type { ToolDefinition } from "../tools.ts";

// Proves the round trip (SPA-619): the client reaches the server, the bearer
// token resolves to a portal user, and a tool answers.
export const whoami: ToolDefinition<typeof WhoamiInput> = {
  name: "whoami",
  title: "Who am I",
  description: "The portal user this connection acts as: id, email, role and customer.",
  inputSchema: WhoamiInput,
  handler: async (_input, { caller }): Promise<WhoamiOutput> => ({
    // registerTool only calls a handler that needs a caller when there is one.
    id: caller!.id,
    email: caller!.email,
    role: caller!.role,
    customerId: caller!.customerId,
  }),
};
