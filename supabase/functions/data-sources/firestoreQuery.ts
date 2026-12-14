// Firestore queries in Query: what the AI writes (or a person edits) for a
// Firestore connection, in place of SQL. A small JSON shape, checked here and
// translated to Firestore's REST API (a StructuredQuery, or a
// StructuredAggregationQuery for totals); the documents that come back are
// flattened into columns and rows like any other engine's. No imports, so
// the unit tests can load it.
//
//   {
//     "collection": "orders",              // or "users/u1/orders"
//     "collectionGroup": false,            // true: every "orders" collection
//     "where": [["status", "==", "paid"], {"or": [["total", ">", 100], ["vip", "==", true]]}],
//     "orderBy": [["createdAt", "desc"]],
//     "limit": 50,
//     "fields": {"order_id": "__id__", "total": "total"},   // result column → field
//     "aggregate": {"orders": ["count"], "revenue": ["sum", "total"]}
//   }

export const DOCUMENT_ID = "__id__";

const OPERATORS: Record<string, string> = {
  "==": "EQUAL",
  "!=": "NOT_EQUAL",
  "<": "LESS_THAN",
  "<=": "LESS_THAN_OR_EQUAL",
  ">": "GREATER_THAN",
  ">=": "GREATER_THAN_OR_EQUAL",
  in: "IN",
  "not-in": "NOT_IN",
  "array-contains": "ARRAY_CONTAINS",
  "array-contains-any": "ARRAY_CONTAINS_ANY",
};
const LIST_OPERATORS = new Set(["in", "not-in", "array-contains-any"]);
// Firestore's own caps.
const MAX_LIST_VALUES = 30;
const MAX_AGGREGATIONS = 5;
const MAX_CONDITIONS = 30;
const MAX_FIELDS = 50;

const KEYS = new Set(["collection", "collectionGroup", "where", "orderBy", "limit", "fields", "aggregate"]);
// An aggregation's alias is a Firestore field name.
const ALIAS = /^[A-Za-z_]\w{0,63}$/;
const SIMPLE_SEGMENT = /^[A-Za-z_]\w*$/;

type Value = string | number | boolean | null | { $timestamp: string } | Value[];
export type Condition = [string, string, Value] | { or: Condition[] };
export type Aggregation = ["count"] | ["sum", string] | ["avg", string];

export type FirestoreQuery = {
  collection: string;
  collectionGroup?: boolean;
  where?: Condition[];
  orderBy?: [string, "asc" | "desc"][];
  limit?: number;
  fields?: Record<string, string>;
  aggregate?: Record<string, Aggregation>;
};

class QueryShapeError extends Error {}
// A declaration (not an arrow), so TypeScript knows the code after it in an
// `if` doesn't run.
function fail(message: string): never {
  throw new QueryShapeError(message);
}

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

function fieldPath(value: unknown, what: string): string {
  if (typeof value !== "string" || !value.trim()) fail(`${what} needs a field name.`);
  const path = (value as string).trim();
  if (path.split(".").some((segment) => !segment)) fail(`"${path}" isn't a field name.`);
  return path;
}

function checkValue(value: unknown, depth = 0): Value {
  if (value === null || typeof value === "string" || typeof value === "boolean") return value as Value;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) fail("Numbers in a query must be finite.");
    return value;
  }
  if (Array.isArray(value)) {
    if (depth > 0) fail("Lists inside lists aren't supported in a query.");
    return value.map((v) => checkValue(v, depth + 1));
  }
  if (isObject(value) && Object.keys(value).length === 1 && typeof value.$timestamp === "string") {
    if (Number.isNaN(Date.parse(value.$timestamp))) fail(`"${value.$timestamp}" isn't a date.`);
    return { $timestamp: new Date(value.$timestamp).toISOString() };
  }
  return fail('Values are text, numbers, true/false, null, lists, or {"$timestamp": "<ISO date>"}.');
}

function checkOperator(op: unknown): string {
  if (typeof op !== "string" || !(op in OPERATORS)) {
    const shown = typeof op === "string" ? op : JSON.stringify(op);
    fail(`"${shown}" isn't an operator. Use one of ${Object.keys(OPERATORS).join(", ")}.`);
  }
  return op as string;
}

// What the operator can compare with: lists for in / not-in /
// array-contains-any, one value otherwise, and null only for == and !=.
function checkOperand(op: string, value: Value) {
  const equality = op === "==" || op === "!=";
  if (LIST_OPERATORS.has(op)) {
    if (!Array.isArray(value) || value.length === 0) fail(`"${op}" needs a list of values.`);
    if ((value as Value[]).length > MAX_LIST_VALUES) fail(`"${op}" takes at most ${MAX_LIST_VALUES} values.`);
  } else if (Array.isArray(value) && !equality) {
    fail(`"${op}" compares one value, not a list.`);
  }
  if (value === null && !equality) fail(`Only "==" and "!=" compare with null.`);
}

function checkOr(condition: Record<string, unknown>, count: { n: number }): Condition {
  if (Object.keys(condition).length !== 1 || !Array.isArray(condition.or) || condition.or.length < 2) {
    fail('Combine conditions with {"or": [condition, condition, …]}.');
  }
  return { or: (condition.or as unknown[]).map((c) => checkCondition(c, count)) };
}

function checkCondition(condition: unknown, count: { n: number }): Condition {
  if (++count.n > MAX_CONDITIONS) fail(`A query has at most ${MAX_CONDITIONS} conditions.`);
  if (isObject(condition)) return checkOr(condition, count);
  if (!Array.isArray(condition) || condition.length !== 3) {
    fail('Each condition is ["field", "operator", value].');
  }
  const [field, rawOp, rawValue] = condition as unknown[];
  const path = fieldPath(field, "A condition");
  if (path === DOCUMENT_ID) fail("Queries can't filter on the document id.");
  const op = checkOperator(rawOp);
  const value = checkValue(rawValue);
  checkOperand(op, value);
  return [path, op, value];
}

function checkAggregation(alias: string, value: unknown): Aggregation {
  if (!ALIAS.test(alias)) fail(`"${alias}" can't name a total: letters, digits and _ only, not starting with a digit.`);
  if (!Array.isArray(value)) fail('Each total is ["count"], ["sum", "field"] or ["avg", "field"].');
  const [kind, field] = value as unknown[];
  if (kind === "count" && value.length === 1) return ["count"];
  if ((kind === "sum" || kind === "avg") && value.length === 2) {
    const path = fieldPath(field, `"${kind}"`);
    if (path === DOCUMENT_ID) fail(`"${kind}" needs a numeric field, not the document id.`);
    return [kind, path];
  }
  return fail('Each total is ["count"], ["sum", "field"] or ["avg", "field"].');
}

// "/orders/" → "orders". A loop rather than a regex, which backtracks on
// long runs of slashes.
function trimSlashes(text: string): string {
  let start = 0;
  let end = text.length;
  while (start < end && text[start] === "/") start++;
  while (end > start && text[end - 1] === "/") end--;
  return text.slice(start, end);
}

function checkCollection(query: Record<string, unknown>): Pick<FirestoreQuery, "collection" | "collectionGroup"> {
  const collection = typeof query.collection === "string" ? trimSlashes(query.collection.trim()) : "";
  if (!collection) fail('The query needs a "collection".');
  const segments = collection.split("/");
  if (segments.some((s) => !s || s === "." || s === "..")) fail(`"${collection}" isn't a collection path.`);
  // collection / doc / collection …: always an odd number of parts.
  if (segments.length % 2 === 0) fail(`"${collection}" is a document's path, not a collection's.`);
  const collectionGroup = query.collectionGroup === true;
  if (query.collectionGroup !== undefined && typeof query.collectionGroup !== "boolean") {
    fail('"collectionGroup" is true or false.');
  }
  if (collectionGroup && segments.length > 1) fail("A collection group query names the collection only (no path).");
  return collectionGroup ? { collection, collectionGroup } : { collection };
}

function checkOrderBy(value: unknown): FirestoreQuery["orderBy"] {
  if (!Array.isArray(value)) fail('"orderBy" is a list of ["field", "asc" or "desc"].');
  return (value as unknown[]).map((entry) => {
    if (!Array.isArray(entry) || entry.length < 1 || entry.length > 2) fail('"orderBy" is a list of ["field", "asc" or "desc"].');
    const path = fieldPath(entry[0], "orderBy");
    const direction = entry[1] ?? "asc";
    if (direction !== "asc" && direction !== "desc") fail('Order "asc" or "desc".');
    // __id__ orders by the document id (toFieldPath: __name__).
    return [path, direction] as [string, "asc" | "desc"];
  });
}

function checkFields(value: unknown): Record<string, string> {
  if (!isObject(value) || Object.keys(value).length === 0) fail('"fields" maps result columns to fields: {"column": "field"}.');
  const entries = Object.entries(value as Record<string, unknown>);
  if (entries.length > MAX_FIELDS) fail(`At most ${MAX_FIELDS} fields.`);
  return Object.fromEntries(
    entries.map(([column, path]) => {
      if (!column.trim() || column.length > 64) fail("Result column names are 1 to 64 characters.");
      return [column, fieldPath(path, `Column "${column}"`)];
    }),
  );
}

function checkWhere(value: unknown): Condition[] {
  if (!Array.isArray(value)) fail('"where" is a list of conditions.');
  const count = { n: 0 };
  return (value as unknown[]).map((c) => checkCondition(c, count));
}

function checkLimit(value: unknown): number {
  if (!Number.isInteger(value) || (value as number) < 1) fail('"limit" is a whole number above 0.');
  return value as number;
}

function checkAggregate(value: unknown): Record<string, Aggregation> {
  if (!isObject(value) || Object.keys(value).length === 0) {
    fail('"aggregate" maps result columns to totals: {"orders": ["count"]}.');
  }
  const entries = Object.entries(value as Record<string, unknown>);
  if (entries.length > MAX_AGGREGATIONS) fail(`Firestore computes at most ${MAX_AGGREGATIONS} totals at once.`);
  return Object.fromEntries(entries.map(([alias, v]) => [alias, checkAggregation(alias, v)]));
}

// The JSON object's parts, each checked; empty lists left out.
function checkQuery(input: Record<string, unknown>): FirestoreQuery {
  const unknownKey = Object.keys(input).find((k) => !KEYS.has(k));
  if (unknownKey) fail(`"${unknownKey}" isn't part of a Firestore query here.`);

  const query: FirestoreQuery = checkCollection(input);
  const where = input.where === undefined ? [] : checkWhere(input.where);
  if (where.length) query.where = where;
  const orderBy = input.orderBy === undefined ? [] : checkOrderBy(input.orderBy)!;
  if (orderBy.length) query.orderBy = orderBy;
  if (input.limit !== undefined) query.limit = checkLimit(input.limit);
  if (input.fields !== undefined) query.fields = checkFields(input.fields);
  if (input.aggregate !== undefined) {
    if (query.fields) fail('A query returns either "fields" or "aggregate" totals, not both.');
    query.aggregate = checkAggregate(input.aggregate);
  }
  return query;
}

// The query as written, checked: the shape above and nothing else. What
// really keeps it read-only is the service account's role (Cloud Datastore
// Viewer): the REST calls used only ever read.
export function parseFirestoreQuery(text: string): { query: FirestoreQuery } | { error: string } {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { error: "The Firestore query isn't valid JSON, so it wasn't run." };
  }
  try {
    if (!isObject(raw)) fail("The Firestore query must be a JSON object.");
    return { query: checkQuery(raw as Record<string, unknown>) };
  } catch (err) {
    if (err instanceof QueryShapeError) return { error: `${err.message} The Firestore query wasn't run.` };
    throw err;
  }
}

// The checked query as stored and shown: tidy, two-space JSON.
export function formatFirestoreQuery(query: FirestoreQuery): string {
  return JSON.stringify(query, null, 2);
}

// ─── To Firestore's REST API ─────────────────────────────────────────────────

// "address.city" → "address.city"; segments that aren't plain names are
// quoted: "order-items.total" → "`order-items`.total".
export function toFieldPath(path: string): string {
  if (path === DOCUMENT_ID) return "__name__";
  return path
    .split(".")
    .map((s) => (SIMPLE_SEGMENT.test(s) ? s : "`" + s.replaceAll("\\", String.raw`\\`).replaceAll("`", "\\`") + "`"))
    .join(".");
}

export function toFirestoreValue(value: Value): any {
  if (value === null) return { nullValue: null };
  if (typeof value === "boolean") return { booleanValue: value };
  if (typeof value === "number") {
    return Number.isSafeInteger(value) ? { integerValue: String(value) } : { doubleValue: value };
  }
  if (typeof value === "string") return { stringValue: value };
  if (Array.isArray(value)) return { arrayValue: { values: value.map(toFirestoreValue) } };
  return { timestampValue: value.$timestamp };
}

function toFilter(condition: Condition): any {
  if (!Array.isArray(condition)) {
    return { compositeFilter: { op: "OR", filters: condition.or.map(toFilter) } };
  }
  const [path, op, value] = condition;
  const field = { fieldPath: toFieldPath(path) };
  // Firestore compares with null through its unary filters.
  if (value === null) return { unaryFilter: { op: op === "==" ? "IS_NULL" : "IS_NOT_NULL", field } };
  return { fieldFilter: { field, op: OPERATORS[op], value: toFirestoreValue(value) } };
}

export function toWhere(conditions: Condition[] | undefined): any {
  if (!conditions?.length) return undefined;
  if (conditions.length === 1) return toFilter(conditions[0]!);
  return { compositeFilter: { op: "AND", filters: conditions.map(toFilter) } };
}

// Where the query runs: the documents root, or the document a subcollection
// hangs from ("users/u1/orders" → parent "…/documents/users/u1").
export function queryTarget(query: FirestoreQuery): { parentPath: string; collectionId: string } {
  const segments = query.collection.split("/");
  return { parentPath: segments.slice(0, -1).join("/"), collectionId: segments.at(-1)! };
}

// The StructuredQuery for documents. `maxRows` + 1 are asked for when the
// query doesn't ask for fewer, so the extra one tells there were more.
export function toStructuredQuery(query: FirestoreQuery, maxRows: number): any {
  const { collectionId } = queryTarget(query);
  const structured: any = { from: [{ collectionId, allDescendants: !!query.collectionGroup }] };
  const where = toWhere(query.where);
  if (where) structured.where = where;
  if (query.orderBy?.length) {
    structured.orderBy = query.orderBy.map(([path, direction]) => ({
      field: { fieldPath: toFieldPath(path) },
      direction: direction === "desc" ? "DESCENDING" : "ASCENDING",
    }));
  }
  if (query.fields) {
    // Only the fields asked for travel back (the id always does).
    const paths = [...new Set(Object.values(query.fields).filter((p) => p !== DOCUMENT_ID))];
    structured.select = { fields: paths.map((p) => ({ fieldPath: toFieldPath(p) })) };
  }
  structured.limit = query.limit && query.limit <= maxRows ? query.limit : maxRows + 1;
  return structured;
}

export function toAggregationQuery(query: FirestoreQuery): any {
  const { collectionId } = queryTarget(query);
  const structuredQuery: any = { from: [{ collectionId, allDescendants: !!query.collectionGroup }] };
  const where = toWhere(query.where);
  if (where) structuredQuery.where = where;
  if (query.limit) structuredQuery.limit = query.limit;
  return {
    structuredAggregationQuery: {
      structuredQuery,
      aggregations: Object.entries(query.aggregate ?? {}).map(([alias, [kind, path]]) => ({
        alias,
        ...(kind === "count" ? { count: {} } : { [kind]: { field: { fieldPath: toFieldPath(path!) } } }),
      })),
    },
  };
}

// ─── From Firestore's REST API ───────────────────────────────────────────────

// A Firestore value as plain JSON: timestamps as ISO strings, references as
// their path ("customers/abc"), maps and arrays kept (shown as JSON).
// One converter per Firestore value type (the value's only key).
const FROM_FIRESTORE: Record<string, (inner: any) => unknown> = {
  nullValue: () => null,
  booleanValue: (v) => v,
  integerValue: (v) => {
    const n = Number(v);
    return Number.isSafeInteger(n) ? n : String(v);
  },
  doubleValue: (v) => (typeof v === "number" ? v : Number(v)),
  timestampValue: (v) => v,
  stringValue: (v) => v,
  bytesValue: (v) => `(${Math.floor((String(v).length * 3) / 4)} bytes)`,
  referenceValue: (v) => documentPath(v),
  geoPointValue: (v) => `${v?.latitude ?? 0}, ${v?.longitude ?? 0}`,
  arrayValue: (v) => (v?.values ?? []).map(fromFirestoreValue),
  mapValue: (v) => Object.fromEntries(Object.entries(v?.fields ?? {}).map(([k, f]) => [k, fromFirestoreValue(f)])),
};

export function fromFirestoreValue(value: any): unknown {
  if (!value || typeof value !== "object") return null;
  const type = Object.keys(value).find((key) => key in FROM_FIRESTORE);
  return type ? FROM_FIRESTORE[type]!(value[type]) : null;
}

// "projects/p/databases/(default)/documents/customers/abc" → "customers/abc".
export function documentPath(name: string): string {
  const at = String(name).indexOf("/documents/");
  return at === -1 ? String(name) : String(name).slice(at + "/documents/".length);
}

// The document's own id: the last part of its path.
export function documentId(name: string): string {
  const path = documentPath(name);
  return path.slice(path.lastIndexOf("/") + 1);
}

// A cell: lists and maps as JSON text, like a JSON column elsewhere.
function cell(value: unknown): unknown {
  return value !== null && typeof value === "object" ? JSON.stringify(value) : value;
}

function valueAt(fields: Record<string, any> | undefined, path: string): unknown {
  let current: any = { mapValue: { fields: fields ?? {} } };
  for (const segment of path.split(".")) {
    current = current?.mapValue?.fields?.[segment];
    if (current === undefined) return null;
  }
  return fromFirestoreValue(current);
}

// Every field of a document as "path → value", maps opened up to `depth`.
function flatten(fields: Record<string, any>, prefix = "", depth = 0, out: [string, unknown][] = []): [string, unknown][] {
  for (const [key, value] of Object.entries(fields ?? {})) {
    const path = prefix + key;
    if (value && "mapValue" in value && depth < 2 && Object.keys(value.mapValue?.fields ?? {}).length) {
      flatten(value.mapValue.fields, `${path}.`, depth + 1, out);
    } else {
      out.push([path, fromFirestoreValue(value)]);
    }
  }
  return out;
}

export type QueryResult = { columns: string[]; rows: unknown[][]; truncated: boolean };

// runQuery's documents as columns and rows. With `fields`, exactly those
// columns; otherwise the document id and every field the documents have, in
// the order first seen.
export function documentsToResult(documents: any[], query: FirestoreQuery, maxRows: number): QueryResult {
  const docs = documents.slice(0, maxRows);
  const truncated = documents.length > maxRows && !(query.limit && query.limit <= maxRows);
  if (query.fields) {
    const columns = Object.keys(query.fields);
    const rows = docs.map((doc) =>
      columns.map((column) => {
        const path = query.fields![column]!;
        return path === DOCUMENT_ID ? documentId(doc.name) : cell(valueAt(doc.fields, path));
      }),
    );
    return { columns, rows, truncated };
  }

  const columns = ["id"];
  const index = new Map<string, number>();
  const flattened = docs.map((doc) => flatten(doc.fields));
  for (const entries of flattened) {
    for (const [path] of entries) {
      if (!index.has(path) && columns.length < MAX_FIELDS) {
        index.set(path, columns.length);
        columns.push(path);
      }
    }
  }
  const rows = docs.map((doc, i) => {
    const row: unknown[] = new Array(columns.length).fill(null);
    row[0] = documentId(doc.name);
    for (const [path, value] of flattened[i] ?? []) {
      const at = index.get(path);
      if (at !== undefined) row[at] = cell(value);
    }
    return row;
  });
  return { columns, rows, truncated };
}

// runAggregationQuery's single result as one row.
export function aggregationToResult(result: any, query: FirestoreQuery): QueryResult {
  const columns = Object.keys(query.aggregate ?? {});
  const values = result?.aggregateFields ?? {};
  return { columns, rows: [columns.map((alias) => cell(fromFirestoreValue(values[alias])))], truncated: false };
}
