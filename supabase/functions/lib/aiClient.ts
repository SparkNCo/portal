// @ts-nocheck
// Shared LLM client for every edge function (debounce analyzers, suggested-features).
// Config comes from AI_PROVIDER / AI_MODEL / AI_BASE_URL / AI_API_KEY — see
// docs/PORTAL_DOCS.md §12. No AI_API_KEY or AI_BASE_URL = AI disabled:
// requestJson throws and callers fall back gracefully.
//
// Calls go through the `aisuite` package's "openai" provider, which works with
// any OpenAI-compatible endpoint (OpenAI, Groq, Gemini, Hugging Face router).
// aisuite drops `response_format` (and `reasoning_effort`), so the strict JSON
// shape is enforced with a single forced tool call instead: the model must
// "call" `respond` with arguments matching the caller's schema.
import { Client } from "npm:aisuite@0.1.1";

const AI_PROVIDER = (Deno.env.get("AI_PROVIDER") || "openai").trim();
const AI_MODEL = Deno.env.get("AI_MODEL")?.trim();
const AI_BASE_URL = Deno.env.get("AI_BASE_URL")?.trim();
const AI_API_KEY = Deno.env.get("AI_API_KEY")?.trim();
// Optional. Same provider, another model, tried once when AI_MODEL is still
// busy after the retries
const AI_FALLBACK_MODEL = Deno.env.get("AI_FALLBACK_MODEL")?.trim();

export function aiEnabled(): boolean {
  return !!AI_API_KEY && !!AI_BASE_URL;
}

// The OpenAI SDK under aisuite already retries 429/5xx twice with backoff.
const client = aiEnabled() ? new Client({ openai: { apiKey: AI_API_KEY, baseURL: AI_BASE_URL } }) : null;

export type JsonSchemaSpec = {
  name: string;
  schema: Record<string, unknown>;
};

// "Too many requests" / "overloaded, try later" (Gemini answers 503 "high
// demand" at peaks).
const BUSY_STATUSES = new Set([429, 500, 502, 503, 504]);

// The provider stayed busy through every retry. Callers can show the message.
export class AiBusyError extends Error {
  readonly status: number;
  constructor(status: number) {
    super("The AI model is busy right now (high demand). Please try again in a minute.");
    this.status = status;
  }
}

const RESPOND_TOOL = "respond";

// aisuite wraps provider errors as "OpenAI API error: 429 ...", without the
// status as a field.
function busyStatus(error: unknown): number | null {
  const match = /API error: (\d{3})\b/.exec(error instanceof Error ? error.message : "");
  const status = match ? Number(match[1]) : null;
  return status && BUSY_STATUSES.has(status) ? status : null;
}

function complete(model: string, prompt: string, spec: JsonSchemaSpec) {
  return client.chat.completions.create({
    model: `openai:${model}`,
    messages: [{ role: "user", content: prompt }],
    tools: [
      {
        type: "function",
        function: {
          name: RESPOND_TOOL,
          description: `Return the answer as ${spec.name}`,
          strict: true,
          parameters: spec.schema,
        },
      },
    ],
    tool_choice: { type: "function", function: { name: RESPOND_TOOL } },
  });
}

// AI_MODEL (with the SDK's retries); if it's still busy and AI_FALLBACK_MODEL is set
async function completeWithFallback(prompt: string, spec: JsonSchemaSpec) {
  try {
    return await complete(AI_MODEL, prompt, spec);
  } catch (error) {
    if (!AI_FALLBACK_MODEL || !busyStatus(error)) throw error;
    console.warn(`[ai] ${AI_MODEL} still busy, trying ${AI_FALLBACK_MODEL}`);
    return await complete(AI_FALLBACK_MODEL, prompt, spec);
  }
}

// Some providers (several Hugging Face ones) wrap the JSON in ```json fences
// or put a <think>…</think> block before it, even with a strict schema.
export function parseJsonContent(raw: string): unknown {
  const text = raw.replace(/<think>[\s\S]*?<\/think>/g, "").trim();
  try {
    return JSON.parse(text);
  } catch {
    const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
    if (fenced) {
      return JSON.parse(fenced[1].trim());
    }
    const start = text.indexOf("{");
    const end = text.lastIndexOf("}");
    if (start >= 0 && end > start) {
      return JSON.parse(text.slice(start, end + 1));
    }
    throw new Error(`${AI_PROVIDER} returned something that isn't JSON`);
  }
}

// `prompt` becomes the sole user message; `spec` describes the strict JSON
// shape the caller needs back (each caller has its own — boolean flags for
// the debounce analyzers, title/description/milestoneId for suggestions).
export async function requestJson<T>(prompt: string, spec: JsonSchemaSpec): Promise<T> {
  if (!client) throw new Error("AI features are disabled (no AI_API_KEY / AI_BASE_URL configured)");
  if (!AI_MODEL) throw new Error("AI features are disabled (no AI_MODEL configured)");

  let response;
  try {
    response = await completeWithFallback(prompt, spec);
  } catch (error) {
    const status = busyStatus(error);
    if (status) {
      console.error(`[ai] ${AI_PROVIDER} still busy after retries`, { status, error: error.message });
      throw new AiBusyError(status);
    }
    throw new Error(`${AI_PROVIDER} error: ${error instanceof Error ? error.message : String(error)}`);
  }

  const message = response.choices?.[0]?.message;
  // Models that ignore tool_choice may answer in plain content instead.
  const raw = message?.tool_calls?.find((call) => call.function?.name === RESPOND_TOOL)?.function.arguments ??
    message?.content;
  if (!raw) throw new Error(`${AI_PROVIDER} returned no content`);
  return parseJsonContent(raw) as T;
}
