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
