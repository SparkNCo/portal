// @ts-nocheck
import { supabase } from "../client.ts";
import { corsHeaders } from "../utils/headers.ts";
import { escapeIlike } from "../utils/slug.ts";
import { createCustomerFlow } from "./createCustomerFlow.ts";
import { createUser } from "./createUser.ts";
import { resendAccountEmail } from "./resendAccountEmail.ts";
import { getAllUsers } from "./getAllUsers.ts";
import { updateUser } from "./updateUser.ts";
import { updateCustomer } from "./updateCustomer.ts";
import { getDeveloperProfile } from "./getDeveloperProfile.ts";
import { updateDeveloperProfile } from "./updateDeveloperProfile.ts";
import { resolveCaller } from "./resolveCaller.ts";
import { testTicketConnection } from "./ticketSystemSettings.ts";
import {
  resolveTestMode,
  testModeBody,
  TestModeRejected,
  type TestRun,
} from "../lib/testMode.ts";

// The requests that can run in test mode (lib/testMode.ts): POST with one of
// these `type`s. Any other request carrying the test-mode header is refused
// rather than run for real.
const TEST_MODE_POST_TYPES = new Set([
  "",
  "developer",
  "stakeholder",
  "customer",
]);

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const url = new URL(req.url);
    const schema = "portal";

    const testRun = resolveTestMode(req);
    if (testRun) {
      const supported =
        req.method === "POST" &&
        TEST_MODE_POST_TYPES.has(url.searchParams.get("type") ?? "");
      if (!supported)
        return jsonResponse(
          { error: "Test mode isn't supported for this request" },
          400,
        );
      return await handlePost(req, url, schema, testRun);
    }

    if (req.method === "GET") {
      console.log("[users GET]", {
        url: url.toString(),
        email: url.searchParams.get("email"),
        hasApiKey: !!req.headers.get("apikey"),
        hasAuth: !!req.headers.get("authorization"),
        apiKeyPrefix: req.headers.get("apikey")?.slice(0, 10),
      });
      return await handleGet(url, schema);
    }
    if (req.method === "PATCH") return await handlePatch(req, url, schema);
    if (req.method === "POST") return await handlePost(req, url, schema);

    return new Response("Method not allowed", { status: 405 });
  } catch (error) {
    if (error instanceof TestModeRejected)
      return jsonResponse({ error: error.message }, 403);
    console.error("[Supabase Error]", error);
    return jsonResponse({ error: error.message }, 500);
  }
});

const handleGet = async (url: URL, schema: string) => {
  const type = url.searchParams.get("type");
  const email = url.searchParams.get("email");

  if (type === "customers") {
    const { data: customerUsers, error: usersError } = await supabase
      .schema(schema)
      .from("users")
      .select("id, email, customer_id")
      .eq("role", "customer");
    if (usersError) throw new Error(usersError.message);

    const clientIds = (customerUsers ?? [])
      .map((u) => u.customer_id)
      .filter((id): id is string => Boolean(id) && UUID_RE.test(id));
    const { data: clients, error: clientsError } = await supabase
      .schema(schema)
      .from("customers")
      .select(
        "customer_id, clientName, linear_slug, stripe_customer_id, preview_links, systems",
      )
      .in("customer_id", clientIds);
    if (clientsError) throw new Error(clientsError.message);

    const clientMap = new Map((clients ?? []).map((c) => [c.customer_id, c]));

    const data = (customerUsers ?? []).map((u) => ({
      id: u.id,
      email: u.email,
      customer_id: u.customer_id,
      clientName: clientMap.get(u.customer_id)?.clientName ?? null,
      linear_slug: clientMap.get(u.customer_id)?.linear_slug ?? null,
      stripe_customer_id:
        clientMap.get(u.customer_id)?.stripe_customer_id ?? null,
      preview_links: clientMap.get(u.customer_id)?.preview_links ?? [],
      // SPA-513: per-project 3rd-party system selection, e.g. which chat
      // provider (CometChat vs Supabase Realtime) this customer's panel uses.
      systems: clientMap.get(u.customer_id)?.systems ?? null,
    }));

    return jsonResponse(data);
  }

  // Preview Links for one customer, readable by any role. Deliberately narrower
  // than `type=customers` (admin-only, includes Stripe ids).
  if (type === "customer-preview-links") {
    const slug = url.searchParams.get("slug");
    if (!slug) return jsonResponse({ error: "slug is required" }, 400);

    // customer_id lets PreviewLinksBanner's inline editor save without another lookup.
    const { data, error } = await supabase
      .schema(schema)
      .from("customers")
      .select("customer_id, preview_links")
      .ilike("clientName", escapeIlike(slug))
      .maybeSingle();
    if (error) throw new Error(error.message);

    return jsonResponse({
      customer_id: data?.customer_id ?? null,
      preview_links: data?.preview_links ?? [],
    });
  }

  if (type === "developer-profile") {
    const userId = url.searchParams.get("userId");
    const profile = await getDeveloperProfile(userId, schema);
    return jsonResponse(profile);
  }

  if (!email) {
    const users = await getAllUsers(schema);
    return jsonResponse(users);
  }

  const user = await fetchUser(email, schema);
  return jsonResponse(user);
};

const handlePatch = async (req: Request, url: URL, schema: string) => {
  const body = await req.json();

  if (url.searchParams.get("type") === "developer-profile") {
    const updatedProfile = await updateDeveloperProfile(body, schema);
    return jsonResponse(updatedProfile);
  }

  if (url.searchParams.get("type") === "customer") {
    // Authorize by the session's identity, never body.customer_id.
    const caller = await resolveCaller(req, schema);
    if (!caller) return jsonResponse({ error: "Unauthorized" }, 401);

    const updatedCustomer = await updateCustomer(body, schema, caller);
    return jsonResponse(updatedCustomer);
  }

  const updatedUser = await updateUser(body, schema, req);
  return jsonResponse(updatedUser);
};

const handlePost = async (
  req: Request,
  url: URL,
  schema: string,
  testRun: TestRun | null = null,
) => {
  const body = await req.json();
  const type = url.searchParams.get("type");

  if (!type || type === "developer" || type === "stakeholder") {
    const newUser = await createUser(body, schema, testRun);
    return jsonResponse(testRun ? testModeBody(testRun, newUser) : newUser);
  }

  if (type === "customer") {
    const result = await createCustomerFlow(body, schema, testRun);
    return jsonResponse(testRun ? testModeBody(testRun, result) : result);
  }

  if (type === "ticket-connection-test") {
    // Add/Edit Customer's "Test connection" for Jira. Admins only: it can
    // use a customer's stored token.
    const refused = await refuseNonAdmin(req, schema);
    if (refused) return refused;

    return jsonResponse(await testTicketConnection(body));
  }

  if (type === "resend-account-email") {
    // Authorize by the bearer token, never body.requestedBy (spoofable).
    const refused = await refuseNonAdmin(req, schema);
    if (refused) return refused;

    const result = await resendAccountEmail(body, schema);
    return jsonResponse(result);
  }

  return jsonResponse({ error: "Invalid type" }, 400);
};

// =========================
// 📦 Helpers
// =========================

// `users.customer_id` may still hold legacy Stripe customer IDs (e.g. "cus_...")
// for rows that predate the customers table migration; only UUIDs match `customers.customer_id`.
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// A 401/403 response unless the bearer token belongs to an admin.
const refuseNonAdmin = async (
  req: Request,
  schema: string,
): Promise<Response | null> => {
  const caller = await resolveCaller(req, schema);
  if (!caller) return jsonResponse({ error: "Unauthorized" }, 401);
  if (caller.role !== "admin")
    return jsonResponse({ error: "Unauthorized" }, 403);
  return null;
};

const jsonResponse = (data: any, status = 200) => {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      ...corsHeaders,
      "Content-Type": "application/json",
    },
  });
};

// =========================
// 🔍 GET ONE USER
// =========================

const fetchUser = async (email: string, schema: string) => {
  const { data, error } = await supabase
    .schema(schema)
    .from("users")
    .select("*")
    // Case-insensitive: Auth and portal.users can store the same address
    // with different casing (Jane@Company.com vs jane@company.com).
    .ilike("email", escapeIlike(email.trim()))
    .maybeSingle();

  if (error) throw new Error(error.message);
  if (!data) return data;

  // `linear_slug`/`clientName` moved off `users` onto `customers`; merge them
  // back into the profile when this user is linked to a client record.
  let client: {
    clientName?: string | null;
    linear_slug?: string | null;
    stripe_customer_id?: string | null;
    mcp_enabled?: boolean | null;
  } | null = null;
  if (data.customer_id && UUID_RE.test(data.customer_id)) {
    const { data: clientRow } = await supabase
      .schema(schema)
      .from("customers")
      .select("clientName, linear_slug, stripe_customer_id, mcp_enabled")
      .eq("customer_id", data.customer_id)
      .maybeSingle();
    client = clientRow;
  }
  data.clientName = client?.clientName ?? null;
  data.linear_slug = client?.linear_slug ?? null;
  data.stripe_customer_id = client?.stripe_customer_id ?? null;
  // SPA-626: whether the client may use the MCP server (shows "Connected apps").
  data.mcp_enabled = client?.mcp_enabled === true;

  if (data.role === "developer") {
    const { data: developerRow } = await supabase
      .schema(schema)
      .from("developers")
      .select("developer_type")
      .eq("user_id", data.id)
      .maybeSingle();
    data.developerType = developerRow?.developer_type ?? "spark_fde";
  }

  if (data.assignment_id?.length > 0) {
    const { data: assignments, error: assignmentError } = await supabase
      .schema(schema)
      .from("assignments")
      .select("*")
      .in("id", data.assignment_id)
      .eq("role", data.role);

    if (assignmentError) throw new Error(assignmentError.message);

    const enrichedAssignments = await Promise.all(
      (assignments ?? []).map(async (assignment: any) => {
        const { data: customerUser } = await supabase
          .schema(schema)
          .from("users")
          .select("customer_id")
          .eq("id", assignment.customer_id)
          .maybeSingle();

        let client: {
          clientName?: string | null;
          linear_slug?: string | null;
          mcp_enabled?: boolean | null;
        } | null = null;
        if (
          customerUser?.customer_id &&
          UUID_RE.test(customerUser.customer_id)
        ) {
          const { data: clientRow } = await supabase
            .schema(schema)
            .from("customers")
            .select("clientName, linear_slug, mcp_enabled")
            .eq("customer_id", customerUser.customer_id)
            .maybeSingle();
          client = clientRow;
        }

        return {
          ...assignment,
          clientName: client?.clientName ?? null,
          linear_slug: client?.linear_slug ?? null,
          mcp_enabled: client?.mcp_enabled === true,
        };
      }),
    );

    return { ...data, assignment_id: enrichedAssignments };
  }

  return data;
};
