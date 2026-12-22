// @ts-nocheck

import { corsHeaders } from "../utils/headers.ts";
import { analyzeBuild } from "./analyze-build.ts";
import { analyzeScale } from "./analyze-scale.ts";
import { analyzeStreamline } from "./analyze-streamline.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: corsHeaders,
    });
  }

  try {
    const url = new URL(req.url);
    console.log(url);

    const type = url.searchParams.get("type");
    console.log(type);

    if (req.method === "POST") {
      if (type === "build") {
        return await analyzeBuild(req);
      }

      if (type === "streamline") {
        return await analyzeStreamline(req);
      }

      if (type === "scale") {
        return await analyzeScale(req);
      }
    }

    return new Response(JSON.stringify({ error: "Not found" }), {
      status: 404,
      headers: {
        ...corsHeaders,
        "Content-Type": "application/json",
      },
    });
  } catch (error) {
    console.error("[Debounce API Error]", error);
    return new Response(JSON.stringify({ error: error.message }), {
      status: 500,
      headers: {
        ...corsHeaders,
        "Content-Type": "application/json",
      },
    });
  }
});
