// Which tools a caller sees (SPA-621): each tool names the roles that may use
// it, and tools/list only offers those, so e.g. billing tools never show up
// for a stakeholder. No imports, so it's unit-tested from Node
// (tests/unit/authorize.spec.ts).

export type McpRole = "customer" | "stakeholder";

// The roles the MCP server is for at all (lib/authorize.ts turns everyone
// else away with a readable message).
export const MCP_ROLES: readonly McpRole[] = ["customer", "stakeholder"];

export const toolsForRole = <T extends { roles: readonly McpRole[] }>(tools: readonly T[], role: McpRole): T[] =>
  tools.filter((tool) => tool.roles.includes(role));

// Per-customer switch (SPA-626): customers.mcp_enabled, off by default, so the
// server can be turned on one client at a time. The caller keeps only the
// initiatives whose client has it on (a stakeholder belongs to one, but the
// rule holds for more); null when none has it, and index.ts answers 403 with
// MCP_NOT_ENABLED_MESSAGE before any tool runs.
type FlaggedCaller<I extends { mcpEnabled: boolean }> = { initiatives: I[]; defaultInitiative: I };

export function withMcpEnabledInitiatives<I extends { mcpEnabled: boolean }, C extends FlaggedCaller<I>>(caller: C): C | null {
  const initiatives = caller.initiatives.filter((i) => i.mcpEnabled);
  const [first] = initiatives;
  if (!first) return null;
  const defaultInitiative = initiatives.includes(caller.defaultInitiative) ? caller.defaultInitiative : first;
  return { ...caller, initiatives, defaultInitiative };
}

export const MCP_NOT_ENABLED_MESSAGE =
  "Connecting apps like Claude to the portal isn't enabled for your account yet. Ask your Spark & Co contact to turn it on.";
