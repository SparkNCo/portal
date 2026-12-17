// Firestore has no schema: a collection's "columns" are the fields its
// documents happen to have. This turns a sample of each collection's
// documents (see firestore.ts) into the same structure JSON the SQL engines
// produce, so the structure viewer and the prompt read it the same way.
// Only field names and types are kept, never values: the AI sees no data.
// Only plain imports, so the unit tests can load it.
import { DOCUMENT_ID } from "./firestoreQuery.ts";

// Maps are opened into "a.b.c" fields this deep; deeper ones stay "map".
const MAX_DEPTH = 3;
const MAX_FIELDS_PER_COLLECTION = 200;

export type SampledCollection = {
  // What the AI queries: the collection id ("orders"), or its path for a
  // top-level one.
  id: string;
  // Shown and described: "orders", or "users/{id}/orders" for a subcollection.
  label: string;
  // A subcollection, queried as a collection group (every "orders" anywhere).
  group: boolean;
  documents: { name: string; fields?: Record<string, any> }[];
};

// Firestore's value type: "string", "integer", "timestamp", …
function typeOf(value: any): string {
  const key = Object.keys(value ?? {})[0] ?? "nullValue";
  return (
    {
      nullValue: "null",
      booleanValue: "boolean",
      integerValue: "integer",
      doubleValue: "double",
      timestampValue: "timestamp",
      stringValue: "string",
      bytesValue: "bytes",
      referenceValue: "reference",
      geoPointValue: "geopoint",
      arrayValue: "array",
      mapValue: "map",
    } as Record<string, string>
  )[key] ?? "unknown";
}

// "projects/p/databases/(default)/documents/customers/abc" → "customers";
// a subcollection's "users/u1/orders/o9" → "users/{id}/orders".
export function referencedCollection(reference: string): string | null {
  const at = reference.indexOf("/documents/");
  const path = at === -1 ? reference : reference.slice(at + "/documents/".length);
  const segments = path.split("/").filter(Boolean);
  if (segments.length < 2) return null;
  return segments
    .slice(0, -1)
    .map((s, i) => (i % 2 === 1 ? "{id}" : s))
    .join("/");
}

type FieldInfo = { types: Set<string>; elementTypes: Set<string>; seen: number; references: Set<string> };

// The field's entry, new when first seen; none past the cap.
function infoFor(infos: Map<string, FieldInfo>, path: string): FieldInfo | null {
  if (!infos.has(path)) {
    if (infos.size >= MAX_FIELDS_PER_COLLECTION) return null;
    infos.set(path, { types: new Set(), elementTypes: new Set(), seen: 0, references: new Set() });
  }
  return infos.get(path)!;
}

function note(info: FieldInfo, type: string, value: any) {
  info.seen++;
  info.types.add(type);
  if (type === "array") {
    for (const element of value.arrayValue?.values ?? []) info.elementTypes.add(typeOf(element));
  }
  const target = type === "reference" ? referencedCollection(value.referenceValue) : null;
  if (target) info.references.add(target);
}

function record(fields: Record<string, any>, prefix: string, depth: number, infos: Map<string, FieldInfo>) {
  for (const [key, value] of Object.entries(fields ?? {})) {
    const path = prefix + key;
    const type = typeOf(value);
    const nested = value?.mapValue?.fields;
    if (type === "map" && depth < MAX_DEPTH && nested && Object.keys(nested).length) {
      record(nested, `${path}.`, depth + 1, infos);
    } else {
      const info = infoFor(infos, path);
      if (info) note(info, type, value);
    }
  }
}

const sorted = (values: Iterable<string>) => [...values].sort((a, b) => a.localeCompare(b));

// "string", "integer | null", "array<string>", …
function typeName(info: FieldInfo): string {
  const types = sorted(info.types).filter((t) => t !== "null");
  const names = types.map((t) =>
    t === "array" && info.elementTypes.size ? `array<${sorted(info.elementTypes).join(" | ")}>` : t,
  );
  return names.join(" | ") || "null";
}

function sampleNote(total: number): string {
  if (!total) return "No documents found";
  return `${total} sampled ${total === 1 ? "document" : "documents"}`;
}

export function buildFirestoreStructure(collections: SampledCollection[], dataSourceId: string, database: string) {
  const tables = collections.map((collection) => {
    const infos = new Map<string, FieldInfo>();
    for (const doc of collection.documents) record(doc.fields ?? {}, "", 1, infos);
    const total = collection.documents.length;

    const columns = [
      { name: DOCUMENT_ID, type: "document id", nullable: false, comment: null },
      ...[...infos].map(([name, info]) => ({
        name,
        type: typeName(info),
        // Missing from some documents, or null in some.
        nullable: info.seen < total || info.types.has("null"),
        comment: null,
      })),
    ];
    const foreignKeys = [...infos]
      .filter(([, info]) => info.references.size === 1)
      .map(([name, info]) => ({
        columns: [name],
        references: { schema: "", table: [...info.references][0], columns: [DOCUMENT_ID] },
      }));

    return {
      schema: "",
      name: collection.label,
      // What to put in the query's "collection".
      collection: collection.id,
      kind: collection.group ? "collection group" : "collection",
      comment: sampleNote(total),
      columns,
      primaryKey: [DOCUMENT_ID],
      foreignKeys,
    };
  });

  return {
    dataSourceId,
    database,
    refreshedAt: new Date().toISOString(),
    tables,
    enums: [],
  };
}
