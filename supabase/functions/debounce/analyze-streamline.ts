// @ts-nocheck
import { corsHeaders } from "../utils/headers.ts";
import { requestJson } from "../lib/aiClient.ts";

export async function analyzeStreamline(req: Request) {
  try {
    const { message } = await req.json();
    console.log("Received message analyzeStreamline:", message);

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
You will receive a prospective client's message. This form is for businesses that are optimizing current processes and want to hire us as their tech team.

Analyze the input text and determine whether it contains enough information for each of the following three categories:

1. "process": the process they are trying to automate
2. "impact": the impact on their business
3. "idea": their thoughts on how to optimize it

For each category, output true if the input clearly describes it, or false if it does not.

Return only a JSON object with these three keys and boolean values. Do not include any extra text.

Now analyze the following prospective client message:

${message}
`;

    const parsed = await requestJson<{
      process: boolean;
      impact: boolean;
      idea: boolean;
    }>(prompt, {
      name: "streamline_analysis",
      schema: {
        type: "object",
        properties: {
          process: { type: "boolean" },
          impact: { type: "boolean" },
          idea: { type: "boolean" },
        },
        required: ["process", "impact", "idea"],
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
    console.error("[AnalyzeStreamline Error]", error);

    return new Response(
      JSON.stringify({
        process: false,
        impact: false,
        idea: false,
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
