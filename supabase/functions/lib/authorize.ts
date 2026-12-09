// Who's calling, and may they (SPA-621). Most edge functions still trust any
// caller and leave permissions to the UI (lib/route-access.ts); this guard is
// for the ones that can't, starting with the MCP server, which skips the UI.
//
// The decision lives here, with no imports, so it's unit-tested from Node
// (tests/unit/authorize.spec.ts). Loading the caller from the database is
// lib/authorizeCaller.ts, which also has the ready-to-use authorize().

export type Role = "admin" | "developer" | "customer" | "stakeholder";

// A client project the caller can work on. `name` is the customer's
// clientName (what users call it, and the portal's route slug); `linearSlug`
// is its id in the ticket system, what tickets, documents and search are
// scoped by. They can't be derived from each other (PORTAL_DOCS.md →
// "clientName vs linear_slug"). Null `linearSlug`: no ticket system yet.
// `mcpEnabled`: customers.mcp_enabled, whether the client may use the MCP
// server (SPA-626, mcp/toolAccess.ts).
export type Initiative = { customerId: string; name: string; linearSlug: string | null; mcpEnabled: boolean };

// The caller as loaded: null profile when the sign-in has no portal.users row.
// `initiatives` in the portal's own order: a customer's own; a stakeholder's
// assignments in the order of users.assignment_id (the first is the one the
// portal opens on).
export type LoadedCaller = {
  id: string;
  email: string;
  profile: { role: string | null; initiatives: Initiative[] } | null;
};

export type AuthorizedCaller = {
  id: string;
  email: string;
  role: AllowedRole;
  initiatives: Initiative[];
  // Used when a request doesn't name an initiative: a customer's own, a
  // stakeholder's first assignment.
  defaultInitiative: Initiative;
};

// The roles a caller may have. Only customers and stakeholders for now:
// their access is per initiative, which is what's loaded. Admins (every
// client) and developers (their assignments) would need their own loading
// in lib/authorizeCaller.ts before they can be allowed here.
export type AllowedRole = "customer" | "stakeholder";

export type AuthorizeOptions = {
  roles: readonly AllowedRole[];
  // An initiative the request is about (its name, linear_slug or customer
  // id). The caller must have access to it.
  customer?: string | null;
};

export type AuthorizeErrorCode = "unauthenticated" | "not_set_up" | "forbidden_role" | "forbidden_customer";

// Thrown when the caller may not go on. `status` is the HTTP status to answer
// with; `message` is written for the person, it's shown to them as is.
export class AuthorizeError extends Error {
  constructor(
    readonly code: AuthorizeErrorCode,
    readonly status: 401 | 403,
    message: string,
    // Whether the request carried a bearer token at all (for a 401: no token
    // vs. one that isn't a signed-in user's, e.g. only the anon key).
    readonly tokenSent = false,
  ) {
    super(message);
  }
}

const ROLE_NAMES: Record<string, string> = {
  admin: "Admin",
  developer: "Developer",
  customer: "Customer",
  stakeholder: "Stakeholder",
};

// "customers and stakeholders" / "customer or stakeholder".
const joinRoles = (roles: readonly string[], word: "and" | "or") =>
  roles.length <= 1 ? roles.join("") : `${roles.slice(0, -1).join(", ")} ${word} ${roles.at(-1)}`;

export const bearerToken = (req: Request) =>
  (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "").trim();

// The initiative `ref` names, among the caller's: by name or linear_slug
// (ignoring case) or customer id. Null when it isn't one of theirs, whether
// or not it exists, so the answer doesn't reveal other clients.
export function findInitiative(initiatives: readonly Initiative[], ref: string): Initiative | null {
  const wanted = ref.trim().toLowerCase();
  if (!wanted) return null;
  return (
    initiatives.find(
      (i) =>
        i.customerId.toLowerCase() === wanted ||
        i.name.toLowerCase() === wanted ||
        (i.linearSlug ?? "").toLowerCase() === wanted,
    ) ?? null
  );
}

// The decision, given the loaded caller (null: no valid session).
export function decideAccess(
  loaded: LoadedCaller | null,
  options: AuthorizeOptions,
  tokenSent: boolean,
): { caller: AuthorizedCaller; initiative: Initiative } {
  if (!loaded) {
    throw new AuthorizeError(
      "unauthenticated",
      401,
      tokenSent ? "Your portal sign-in has expired or isn't valid. Sign in again." : "Sign in to the portal first.",
      tokenSent,
    );
  }

  const role = loaded.profile?.role ?? null;
  if (!loaded.profile || !role || !ROLE_NAMES[role]) {
    throw new AuthorizeError(
      "not_set_up",
      403,
      "This sign-in doesn't have a portal account set up yet. Ask your Spark & Co contact to finish setting it up.",
    );
  }

  if (!options.roles.includes(role as AllowedRole)) {
    const allowed = joinRoles(options.roles.map((r) => r + "s"), "and");
    const article = role === "admin" ? "an" : "a";
    throw new AuthorizeError(
      "forbidden_role",
      403,
      `This is only for ${allowed}. You're signed in with ${article} ${ROLE_NAMES[role]} account (${loaded.email}); sign in with a ${joinRoles(options.roles, "or")} account instead.`,
    );
  }

  const initiatives = loaded.profile.initiatives;
  const [first] = initiatives;
  if (!first) {
    throw new AuthorizeError(
      "not_set_up",
      403,
      role === "stakeholder"
        ? "Your account isn't assigned to any initiative yet. Ask your Spark & Co contact to assign you."
        : "Your account isn't linked to an initiative yet. Ask your Spark & Co contact to finish setting it up.",
    );
  }

  const caller: AuthorizedCaller = {
    id: loaded.id,
    email: loaded.email,
    role: role as AllowedRole,
    initiatives,
    defaultInitiative: first,
  };

  if (options.customer == null || options.customer.trim() === "") {
    return { caller, initiative: caller.defaultInitiative };
  }
  const initiative = findInitiative(initiatives, options.customer);
  if (!initiative) {
    throw new AuthorizeError(
      "forbidden_customer",
      403,
      `You don't have access to "${options.customer.trim()}". Your initiatives: ${initiatives.map((i) => i.name).join(", ")}.`,
    );
  }
  return { caller, initiative };
}

// The guard, with the loading injected (lib/authorizeCaller.ts passes the
// database one; tests pass their own).
export async function authorizeWith(
  req: Request,
  options: AuthorizeOptions,
  loadCaller: (token: string) => Promise<LoadedCaller | null>,
) {
  const token = bearerToken(req);
  return decideAccess(token ? await loadCaller(token) : null, options, !!token);
}
