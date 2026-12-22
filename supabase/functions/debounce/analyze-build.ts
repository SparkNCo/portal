// @ts-nocheck
import { corsHeaders } from "../utils/headers.ts";
import { requestJson } from "../lib/aiClient.ts";

export async function analyzeBuild(req: Request) {
  try {
    const { message } = await req.json();
    console.log("Received message analyzeBuild:", message);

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
You will receive a prospective client's message. This form is for customers who are building a new product and want to hire us to develop it.

Analyze the input text and determine whether it contains enough information for each of the following three categories:

1. "audience": who the product is for
2. "problem": the problem they are trying to fix
3. "solution": how they intend to fix it

For each category, output true if the input clearly describes it, or false if it does not.

Return only a JSON object with these three keys and boolean values. Do not include any extra text.

Now analyze the following prospective client message:

${message}
`;

    const parsed = await requestJson<{
      audience: boolean;
      problem: boolean;
      solution: boolean;
    }>(prompt, {
      name: "build_analysis",
      schema: {
        type: "object",
        properties: {
          audience: { type: "boolean" },
          problem: { type: "boolean" },
          solution: { type: "boolean" },
        },
        required: ["audience", "problem", "solution"],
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
    console.error("[AnalyzeBuild Error]", error);

    return new Response(
      JSON.stringify({
        audience: false,
        problem: false,
        solution: false,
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
