import { supabase } from "@/lib/supabase-client";
import { API_JSON_HEADERS } from "@/lib/api-headers";

// The global query (SPA-582): a question about one client's project, answered
// from its documents, test cases and issues. See supabase/functions/ask.

export type AskSourceType = "document" | "test" | "issue";

export type AskSource = {
  type: AskSourceType;
  // Document id, test case id, or the issue's Linear id.
  id: string;
  // How it's named in the answer: the issue identifier (SPA-456), the
  // document's id, the test case's short id.
  ref: string;
  title: string;
  // Issues only.
  status: string | null;
  // Issues only: bug or feature (the source opens on Monitor either way).
  kind?: "bug" | "feature" | null;
};

export type AskAnswer = {
  question: string;
  // false: nothing in the project covers the question (answer is empty or
  // says so).
  found: boolean;
  // A short heading for the answer (empty when not found, and missing from
  // answers before it was added).
  title?: string;
  // Markdown: a text with its values in bold for status and date questions,
  // bullet points for the rest (one plain sentence when not found).
  answer: string;
  sources: AskSource[];
};

export const MAX_QUESTION_LENGTH = 500;
// Earlier questions and answers sent with a follow-up (the function keeps the
// same number).
export const MAX_HISTORY_TURNS = 3;

// One earlier question and its answer, sent with a follow-up as context.
export type AskTurn = { question: string; answer: string };

// Uses the session's token: the function checks the caller can see `slug`.
// `history`: the conversation so far, newest last.
export async function askProject(slug: string, question: string, history: AskTurn[] = []): Promise<AskAnswer> {
  const {
    data: { session },
  } = await supabase.auth.getSession();

  const res = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/ask`, {
    method: "POST",
    headers: { ...API_JSON_HEADERS, Authorization: `Bearer ${session?.access_token ?? ""}` },
    body: JSON.stringify({ slug, question, history: history.slice(-MAX_HISTORY_TURNS) }),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw new Error(body?.error ?? "Couldn't answer the question. Please try again.");
  }
  return res.json();
}
