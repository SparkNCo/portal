// The prompt the AI writes a Firestore query from (in place of SQL): the
// collections and fields sampled from the database (firestoreStructure.ts)
// and the query's JSON shape (firestoreQuery.ts). One query per question: no
// joins and no grouping, so questions that need them are "unanswerable".
// Only plain imports, so the unit tests can load it.
import { MAX_ROWS, type Structure } from "./describeStructure.ts";
import { omittedNote } from "./relevantStructure.ts";

type Collection = Structure["tables"][number] & { collection?: string };

// "orders (collection) — query it as "collection": "orders""
//   - __id__ document id
//   - customer reference → customers
export function describeFirestoreStructure(structure: Structure): string {
  const lines: string[] = [];
  for (const table of structure.tables as Collection[]) {
    const id = table.collection ?? table.name;
    const how =
      table.kind === "collection group"
        ? `query it as "collection": "${id}", "collectionGroup": true`
        : `query it as "collection": "${id}"`;
    lines.push(`${table.name} (${table.kind}) — ${how}`);
    for (const column of table.columns) {
      const fk = table.foreignKeys.find((f) => f.columns.includes(column.name));
      const parts = [`  - ${column.name} ${column.type}`];
      if (column.nullable) parts.push("(sometimes missing or null)");
      if (fk) parts.push(`→ ${fk.references.table}`);
      lines.push(parts.join(" "));
    }
  }
  return lines.join("\n");
}

function columnsRule(columns: string[] | undefined): string {
  if (!columns?.length) {
    return '- Name the result columns clearly in "fields" (or "aggregate"), e.g. {"customer_name": "name"}.';
  }
  return `- The result columns are exactly these, in this order: ${columns.join(", ")}. Use them as the keys of "fields" (or of "aggregate" for totals), each mapped to the field it comes from. If one can't come from this collection, leave it out.`;
}

export function buildFirestorePrompt(
  structure: Structure,
  question: string,
  today: string,
  columns?: string[],
  // Collections left out of `structure` (relevantStructure.ts), by name.
  omitted: string[] = [],
): string {
  return `You write Firestore queries for a business user who asks questions in plain language (in any language).

The database has exactly these collections and fields (sampled from its documents) — use no others:

${describeFirestoreStructure(structure)}${omittedNote(omitted, "collections")}

Write the query as a JSON object with this shape (only "collection" is required):
{
  "collection": "orders",
  "collectionGroup": false,
  "where": [["status", "==", "paid"], {"or": [["total", ">", 100], ["vip", "==", true]]}],
  "orderBy": [["createdAt", "desc"]],
  "limit": 50,
  "fields": {"order_id": "__id__", "customer": "customerName", "total": "total"}
}
or, for totals (count, sum, average) instead of documents:
{
  "collection": "orders",
  "where": [["status", "==", "paid"]],
  "aggregate": {"paid_orders": ["count"], "revenue": ["sum", "total"], "average_order": ["avg", "total"]}
}

Rules:
- ONE collection per query. Firestore can't join collections or group documents (no GROUP BY, no "per customer" or "per month" totals in one query). If the question needs either, set answerable to false, sql to an empty string, and say so in explanation.
- "where" is a list of conditions that must all hold: ["field", operator, value], with operators ==, !=, <, <=, >, >=, in, not-in, array-contains, array-contains-any. in, not-in and array-contains-any take a list of at most 30 values. Combine alternatives with {"or": [condition, condition, …]}.
- Values are text, numbers, true/false or null. Compare timestamp fields with {"$timestamp": "2026-01-01T00:00:00Z"}, never with a plain date string.
- Text matches exactly and case-sensitively: there's no LIKE or "contains" for text. If the question needs a partial text match, set answerable to false.
- Nested fields use dots ("address.city"). "__id__" is the document's id: use it in "fields" or "orderBy", never in "where".
- When a condition uses <, <=, >, >= or !=, order by that field first.
- "fields" maps each result column to a field; without it every field comes back. "aggregate" holds at most 5 totals; a query has "fields" or "aggregate", not both.
${columnsRule(columns)}
- At most ${MAX_ROWS} documents: set "limit" when the question doesn't already ask for fewer.
- Today is ${today}; resolve relative dates ("this year", "last month") from it.
- sql: the JSON query as text (the field is named sql for every database).
- explanation: one or two short sentences saying what the query returns, always written in English, whatever language the question is in. Never switch to another language (Spanish, Chinese…). Collection, field and value names stay as they are in the database.

Question: ${question}

Write the explanation in English.`;
}
