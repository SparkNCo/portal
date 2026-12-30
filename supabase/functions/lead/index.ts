// @ts-nocheck

import { corsHeaders } from "../utils/headers.ts";
import { handleCreateLead } from "./handleCreateLead.ts";
import { handleGetLeads } from "./handleGetLeads.ts";
import { handleUpdateLead } from "./handleUpdateLead.ts";
import { adminLeadsOverviewRoute } from "./adminOverview.ts";
import { adminCadenceRoute } from "./adminCadence.ts";
import { adminFollowupsRoute } from "./adminFollowups.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: corsHeaders,
    });
  }

  // Admin → Insights → Leads (SPA-610): admins only, checked inside. Every
  // other request is the marketing site's, routed by method below.
  if (req.method === "GET" && new URL(req.url).pathname === "/lead/admin-overview") {
    return adminLeadsOverviewRoute(req);
  }
  // SPA-783: stop or resume a lead's email cadence. Admins only.
  if (req.method === "POST" && new URL(req.url).pathname === "/lead/admin-cadence") {
    return adminCadenceRoute(req);
  }
  // SPA-783: review, edit and approve the emails waiting to go out. Admins only.
  if ((req.method === "GET" || req.method === "POST") && new URL(req.url).pathname === "/lead/admin-followups") {
    return adminFollowupsRoute(req);
  }

  try {
    switch (req.method) {
      case "GET":
        return await handleGetLeads(req);

      case "POST":
        return await handleCreateLead(req);

      case "PUT":
        return await handleUpdateLead(req);

      default:
        return new Response(JSON.stringify({ error: "Method not allowed" }), {
          status: 405,
          headers: {
            ...corsHeaders,
            "Content-Type": "application/json",
          },
        });
    }
  } catch (error) {
    console.error("[Leads API Error]", error);

    return new Response(JSON.stringify({ error: error.message }), {
      status: 500,
      headers: {
        ...corsHeaders,
        "Content-Type": "application/json",
      },
    });
  }
});
