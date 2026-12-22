// @ts-nocheck
import { corsHeaders } from "../utils/headers.ts";
import { requestJson } from "../lib/aiClient.ts";

export async function analyzeScale(req: Request) {
  try {
    const { message } = await req.json();
    console.log("Received message analyzeScale:", message);

    if (!message || typeof message !== "string") {
      return new Response(JSON.stringify({ error: "Invalid message" }), {
        status: 400,
        headers: {
          ...corsHeaders,
          "Content-Type": "application/json",
        },
      });
    }

    const prompt = `
You will receive a prospective client's message. This form is for businesses that already have a product and a team, and need AI efficiency through FDEs or a platform license.

Analyze the input text and determine whether it contains enough information for each of the following three categories:

1. "team": who is currently working on their product
2. "system": the system they are working on
3. "limitations": the obstacles they are facing

For each category, output true if the input clearly describes it, or false if it does not.

Return only a JSON object with these three keys and boolean values. Do not include any extra text.

Now analyze the following prospective client message:

${message}
`;

    const parsed = await requestJson<{
      team: boolean;
      system: boolean;
      limitations: boolean;
    }>(prompt, {
      name: "scale_analysis",
      schema: {
        type: "object",
        properties: {
          team: { type: "boolean" },
          system: { type: "boolean" },
          limitations: { type: "boolean" },
        },
        required: ["team", "system", "limitations"],
        additionalProperties: false,
      },
    });

    return new Response(JSON.stringify(parsed), {
      status: 200,
      headers: {
        ...corsHeaders,
        "Content-Type": "application/json",
      },
    });
  } catch (error) {
    console.error("[AnalyzeScale Error]", error);

    return new Response(
      JSON.stringify({
        team: false,
        system: false,
        limitations: false,
      }),
      {
        status: 500,
        headers: {
          ...corsHeaders,
          "Content-Type": "application/json",
        },
      },
    );
  }
}
