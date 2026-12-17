// @ts-nocheck
// Keeps the prompt within the AI provider's size limit (Groq's free tier
// refuses a request over 8,000 tokens a minute) on large databases: when the
// whole structure is too long, only the tables / collections related to the
// question go to the AI, in full, and the rest by name only. A small
// structure goes as it is. No imports, so the unit tests can load it.
import type { Structure } from "./describeStructure.ts";

type Table = Structure["tables"][number];

// About 3,500 tokens of structure, which leaves room for the rules and the
// question under 8,000.
export const MAX_STRUCTURE_CHARS = 12000;

// Words that say nothing about which table a question is about.
const STOP_WORDS = new Set([
  "the", "and", "for", "with", "from", "that", "this", "what", "which", "who", "whose", "how", "many", "much",
  "show", "list", "give", "get", "find", "all", "any", "every", "each", "are", "was", "were", "has", "have",
  "first", "last", "top", "most", "least", "per", "by", "of", "in", "on", "to", "is", "id", "ids", "me",
  "los", "las", "del", "con", "por", "para", "que", "cual", "cuales", "cuantos", "cuantas", "todos", "todas",
  "mostrar", "muestra", "dame", "lista", "primer", "primero", "ultimo", "una", "uno", "el", "la", "de",
]);

// "createdAt" / "order_items" / "users/{id}/orders" / "address.city" →
// ["created", "at"] / ["order", "items"] / ["users", "orders"] / ["address", "city"]
export function identifierWords(identifier: string): string[] {
  return identifier
    .replace(/\{[^}]*\}/g, " ")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

function questionWords(question: string): string[] {
  const words = question
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 3 && !STOP_WORDS.has(w));
  return [...new Set(words)];
}

// "business" matches "businesses", "order" matches "orders": the same word
// or, from 4 letters, one starting with the other.
function matches(word: string, candidate: string): boolean {
  if (word === candidate) return true;
  return Math.min(word.length, candidate.length) >= 4 && (candidate.startsWith(word) || word.startsWith(candidate));
}

const matchesAny = (word: string, candidates: string[]) => candidates.some((c) => matches(word, c));

// A question word in the table's name counts much more than one in a column.
function score(table: Table, words: string[]): number {
  const nameWords = identifierWords(table.name);
  const columnWords = table.columns.map((c) => identifierWords(c.name));
  let total = 0;
  for (const word of words) {
    if (matchesAny(word, nameWords)) total += 10;
    else if (columnWords.some((cw) => matchesAny(word, cw))) total += 1;
  }
  return total;
}

// What the prompt calls a table: "public.orders" for SQL, the label for a
// Firestore collection.
const tableLabel = (table: Table) => (table.schema ? `${table.schema}.${table.name}` : table.name);
const tableKey = (table: Table) => `${table.schema ?? ""}.${table.name}`;

// A table too long by itself: the columns the question names first, then the
// key columns, then the others, while it fits.
function trimColumns(table: Table, words: string[], fits: (t: Table) => boolean): Table {
  const keyColumns = new Set([...table.primaryKey, "__id__"]);
  const rank = (c: Table["columns"][number]) =>
    words.some((w) => matchesAny(w, identifierWords(c.name))) ? 0 : keyColumns.has(c.name) ? 1 : 2;
  const ordered = [...table.columns].sort((a, b) => rank(a) - rank(b));
  const kept: Table["columns"] = [];
  for (const column of ordered) {
    const next = { ...table, columns: [...kept, column] };
    if (kept.length && !fits(next)) break;
    kept.push(column);
  }
  // Back in the table's own order.
  const keptNames = new Set(kept.map((c) => c.name));
  return { ...table, columns: table.columns.filter((c) => keptNames.has(c.name)) };
}

export type RelevantStructure = {
  structure: Structure;
  // Tables left out, by name: the prompt says they exist.
  omitted: string[];
};

// `describe` is how the prompt writes the structure (SQL or Firestore), so
// the size is measured as it will be sent.
export function relevantStructure(
  structure: Structure,
  question: string,
  describe: (structure: Structure) => string,
  maxChars = MAX_STRUCTURE_CHARS,
): RelevantStructure {
  if (describe(structure).length <= maxChars) {
    return { structure, omitted: [] };
  }

  const words = questionWords(question);
  const scores = new Map(structure.tables.map((t) => [tableKey(t), score(t, words)]));

  // A table a matching one joins to (either way) is likely needed too.
  for (const table of structure.tables) {
    if (scores.get(tableKey(table))! < 10) continue;
    for (const other of structure.tables) {
      const linked =
        table.foreignKeys.some((fk) => fk.references.table === other.name) ||
        other.foreignKeys.some((fk) => fk.references.table === table.name);
      if (linked && other !== table) scores.set(tableKey(other), scores.get(tableKey(other))! + 2);
    }
  }

  // By score; equal scores keep the structure's order.
  const ranked = structure.tables
    .map((table, index) => ({ table, index, score: scores.get(tableKey(table))! }))
    .sort((a, b) => b.score - a.score || a.index - b.index);

  const withTables = (tables: Table[]): Structure => {
    // Only the enum types the kept columns use.
    const types = new Set(tables.flatMap((t) => t.columns.map((c) => c.type)));
    const enums = structure.enums.filter((e) => types.has(e.name) || types.has(`${e.schema}.${e.name}`));
    return { ...structure, tables, enums };
  };
  const fits = (tables: Table[]) => describe(withTables(tables)).length <= maxChars;

  const kept: Table[] = [];
  for (const { table, score: tableScore } of ranked) {
    if (fits([...kept, table])) {
      kept.push(table);
    } else if (!kept.length && tableScore > 0) {
      // The table the question is about doesn't fit by itself: its most
      // relevant columns.
      kept.push(trimColumns(table, words, (t) => fits([t])));
    }
  }

  // Back in the structure's order, so the prompt reads as before.
  const keptKeys = new Set(kept.map(tableKey));
  const tables = structure.tables
    .filter((t) => keptKeys.has(tableKey(t)))
    .map((t) => kept.find((k) => tableKey(k) === tableKey(t))!);
  const omitted = structure.tables.filter((t) => !keptKeys.has(tableKey(t))).map(tableLabel);
  return { structure: withTables(tables), omitted };
}

// The line the prompt adds under the structure when tables were left out.
export function omittedNote(omitted: string[], noun: "tables" | "collections"): string {
  if (!omitted.length) return "";
  return `\n\nThe database also has these ${noun}, whose fields aren't shown because they don't seem related to the question: ${omitted.join(", ")}. If the question needs one of them, set answerable to false and say in explanation which one, so the user can ask about it by name.`;
}
