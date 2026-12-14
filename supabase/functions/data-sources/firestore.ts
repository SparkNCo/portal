// @ts-nocheck
// Firestore connections (Query). No driver: Firestore's REST API over fetch,
// authenticated as the client's service account (its key is the secret kept
// in Vault). The service account should only have the Cloud Datastore Viewer
// role, so Google itself refuses any write; the calls below only read anyway.
//   firestoreQuery.ts — the query shape, its translation, the result rows
//   firestoreStructure.ts — the structure, from sampled documents
import type { ConnectionConfig } from "./postgresClient.ts";
import { parseServiceAccount, type ServiceAccount } from "./serviceAccount.ts";
import {
  aggregationToResult,
  documentsToResult,
  parseFirestoreQuery,
  queryTarget,
  toAggregationQuery,
  toStructuredQuery,
} from "./firestoreQuery.ts";
import { buildFirestoreStructure, type SampledCollection } from "./firestoreStructure.ts";
import { MAX_ROWS } from "../query/describeStructure.ts";
import { runWithConcurrency } from "../utils/concurrency.ts";

const SCOPE = "https://www.googleapis.com/auth/datastore";
const API = "https://firestore.googleapis.com/v1";
const CONNECT_TIMEOUT_MS = 10_000;
const QUERY_TIMEOUT_SECONDS = 15;
// Reading the structure: how many collections, and documents from each. Every
// document read is billed to the client's project, so it's a small sample.
const MAX_COLLECTIONS = 50;
const SAMPLE_SIZE = 20;
// Subcollections are looked for under this many of each collection's sampled
// documents (one call each).
const SUBCOLLECTION_PROBES = 3;
const MAX_SUBCOLLECTIONS = 25;
// Calls to Firestore at once while reading the structure.
const CONCURRENCY = 5;

export class FirestoreError extends Error {
  constructor(message: string, readonly status: number, readonly code: string) {
    super(message);
  }
}

// ─── Auth ────────────────────────────────────────────────────────────────────

function accountOf(config: ConnectionConfig): ServiceAccount {
  const parsed = parseServiceAccount(config.password);
  if ("error" in parsed) throw new FirestoreError(parsed.error, 400, "INVALID_KEY");
  return parsed.account;
}

function base64url(bytes: Uint8Array): string {
  const base64 = btoa(String.fromCodePoint(...bytes));
  let end = base64.length;
  while (end > 0 && base64[end - 1] === "=") end--;
  return base64.slice(0, end).replaceAll("+", "-").replaceAll("/", "_");
}
const encodeJson = (value: unknown) => base64url(new TextEncoder().encode(JSON.stringify(value)));

async function signingKey(pem: string): Promise<CryptoKey> {
  const body = pem.replace(/-----(BEGIN|END) PRIVATE KEY-----/g, "").replace(/\s+/g, "");
  const der = Uint8Array.from(atob(body), (c) => c.codePointAt(0)!);
  return await crypto.subtle.importKey("pkcs8", der, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
}

// Tokens last an hour; reused while this function instance lives, per key.
const tokens = new Map<string, { token: string; expiresAt: number }>();

async function accessToken(account: ServiceAccount): Promise<string> {
  const cacheKey = `${account.clientEmail}:${account.privateKeyId}`;
  const cached = tokens.get(cacheKey);
  if (cached && cached.expiresAt > Date.now() + 60_000) return cached.token;

  const now = Math.floor(Date.now() / 1000);
  const unsigned = `${encodeJson({ alg: "RS256", typ: "JWT", kid: account.privateKeyId })}.${encodeJson({
    iss: account.clientEmail,
    scope: SCOPE,
    aud: account.tokenUri,
    iat: now,
    exp: now + 3600,
  })}`;
  let key: CryptoKey;
  try {
    key = await signingKey(account.privateKey);
  } catch {
    throw new FirestoreError("The service account's private key couldn't be read.", 400, "INVALID_KEY");
  }
  const signature = new Uint8Array(
    await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(unsigned)),
  );

  const res = await fetch(account.tokenUri, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: `${unsigned}.${base64url(signature)}`,
    }),
    signal: AbortSignal.timeout(CONNECT_TIMEOUT_MS),
  });
  const body = await res.json().catch(() => null);
  if (!res.ok || !body?.access_token) {
    throw new FirestoreError(body?.error_description ?? body?.error ?? `HTTP ${res.status}`, res.status, "AUTH_FAILED");
  }
  tokens.set(cacheKey, { token: body.access_token, expiresAt: Date.now() + (body.expires_in ?? 3600) * 1000 });
  return body.access_token;
}

// ─── REST calls ──────────────────────────────────────────────────────────────

function documentsRoot(config: ConnectionConfig, account: ServiceAccount): string {
  const database = config.database || "(default)";
  return `projects/${encodeURIComponent(account.projectId)}/databases/${encodeURIComponent(database)}/documents`;
}

const encodePath = (path: string) => path.split("/").filter(Boolean).map(encodeURIComponent).join("/");

// POST {API}/{root}[/{parentPath}]:{method}, as the service account.
async function call(config: ConnectionConfig, parentPath: string, method: string, body: unknown, timeoutMs: number) {
  const account = accountOf(config);
  const token = await accessToken(account);
  const parent = parentPath ? `/${encodePath(parentPath)}` : "";
  const res = await fetch(`${API}/${documentsRoot(config, account)}${parent}:${method}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const error = Array.isArray(data) ? data[0]?.error : data?.error;
    throw new FirestoreError(error?.message ?? `HTTP ${res.status}`, res.status, error?.status ?? "UNKNOWN");
  }
  return data;
}

// The collection ids directly under the root, or under one document.
async function collectionIds(config: ConnectionConfig, documentPath: string, max: number): Promise<string[]> {
  const ids: string[] = [];
  let pageToken: string | undefined;
  do {
    const page = await call(
      config,
      documentPath,
      "listCollectionIds",
      { pageSize: Math.min(100, max - ids.length), ...(pageToken && { pageToken }) },
      CONNECT_TIMEOUT_MS,
    );
    ids.push(...(page?.collectionIds ?? []));
    pageToken = page?.nextPageToken;
  } while (pageToken && ids.length < max);
  return ids.slice(0, max);
}

async function runStructured(config: ConnectionConfig, parentPath: string, structuredQuery: any, timeoutMs: number) {
  const results = await call(config, parentPath, "runQuery", { structuredQuery }, timeoutMs);
  return (results ?? []).map((r: any) => r.document).filter(Boolean);
}

// ─── Engine ──────────────────────────────────────────────────────────────────

// Null if the database answers; otherwise why it didn't.
export async function testFirestoreConnection(config: ConnectionConfig): Promise<string | null> {
  try {
    await collectionIds(config, "", 1);
    return null;
  } catch (err) {
    console.error("[data-sources] Firestore test failed", { project: config.host, error: String(err?.message ?? err) });
    return describeFirestoreError(err, config);
  }
}

// A few documents of each collection, and the subcollections found under
// them (each sampled as a collection group). Fails only if Firestore can't be
// read at all; a collection that can't be sampled is listed without fields.
export async function readFirestoreStructure(config: ConnectionConfig, dataSourceId: string) {
  const sample = async (collectionId: string, group: boolean) => {
    try {
      return await runStructured(
        config,
        "",
        { from: [{ collectionId, allDescendants: group }], limit: SAMPLE_SIZE },
        QUERY_TIMEOUT_SECONDS * 1000,
      );
    } catch (err) {
      console.error("[data-sources] sampling a Firestore collection failed", { collectionId, error: err?.message });
      return [];
    }
  };

  const topLevel = await collectionIds(config, "", MAX_COLLECTIONS);
  // In the order listed, whatever order they finish in.
  const collections: SampledCollection[] = topLevel.map((id) => ({ id, label: id, group: false, documents: [] }));
  // collection id → where it was found ("users/{id}/orders").
  const subcollections = new Map<string, string>();
  await runWithConcurrency(collections, CONCURRENCY, async (collection) => {
    collection.documents = await sample(collection.id, false);
    const found = await Promise.all(
      collection.documents.slice(0, SUBCOLLECTION_PROBES).map((doc) => {
        const docPath = doc.name.slice(doc.name.indexOf("/documents/") + "/documents/".length);
        return collectionIds(config, docPath, MAX_SUBCOLLECTIONS).catch(() => [] as string[]);
      }),
    );
    for (const child of found.flat()) {
      if (!subcollections.has(child) && subcollections.size < MAX_SUBCOLLECTIONS) {
        subcollections.set(child, `${collection.id}/{id}/${child}`);
      }
    }
  });
  const groups: SampledCollection[] = [...subcollections].map(([id, label]) => ({ id, label, group: true, documents: [] }));
  await runWithConcurrency(groups, CONCURRENCY, async (group) => {
    group.documents = await sample(group.id, true);
  });
  collections.push(...groups);

  const account = accountOf(config);
  return buildFirestoreStructure(collections, dataSourceId, `${account.projectId}/${config.database || "(default)"}`);
}

// Runs a checked query (firestoreQuery.ts): its documents, or its totals.
export async function runFirestoreQuery(config: ConnectionConfig, text: string) {
  const parsed = parseFirestoreQuery(text);
  if ("error" in parsed) throw new FirestoreError(parsed.error, 400, "INVALID_QUERY");
  const { query } = parsed;
  const { parentPath } = queryTarget(query);
  const timeout = QUERY_TIMEOUT_SECONDS * 1000;

  if (query.aggregate) {
    const results = await call(config, parentPath, "runAggregationQuery", toAggregationQuery(query), timeout);
    return aggregationToResult(results?.[0]?.result, query);
  }
  const documents = await runStructured(config, parentPath, toStructuredQuery(query, MAX_ROWS), timeout);
  return documentsToResult(documents, query, MAX_ROWS);
}

const isTimeout = (err: any) => err?.name === "TimeoutError" || err?.name === "AbortError";

// What went wrong reaching Firestore, in words an admin can act on.
export function describeFirestoreError(err: any, config: ConnectionConfig, prefix = "Couldn't connect: "): string {
  const message = String(err?.message ?? err ?? "");
  const project = config.host || "the project";
  const database = config.database || "(default)";
  if (isTimeout(err)) return `Firestore didn't answer within ${CONNECT_TIMEOUT_MS / 1000} seconds. Try again.`;
  if (err?.code === "INVALID_KEY") return message;
  if (err?.code === "AUTH_FAILED") {
    return /invalid_grant|account not found|invalid jwt/i.test(message)
      ? "Google refused the service account key: it may have been deleted or disabled. Create a new key and paste it."
      : `Google refused the service account key (${message}).`;
  }
  if (/has not been used in project|is disabled|SERVICE_DISABLED/i.test(message)) {
    return `The Cloud Firestore API isn't enabled in ${project}. Enable it in the Google Cloud console, then try again.`;
  }
  if (err?.code === "PERMISSION_DENIED") {
    return `The service account can't read Firestore in ${project}. Give it the Cloud Datastore Viewer role (IAM), then try again.`;
  }
  if (err?.code === "NOT_FOUND") return `There's no Firestore database "${database}" in ${project}.`;
  if (/datastore mode/i.test(message)) {
    return `"${database}" is a Firestore database in Datastore mode. Query reads Firestore in Native mode only.`;
  }
  return `${prefix}${message}`;
}

// What went wrong running a query, for the person who asked.
export function describeFirestoreQueryError(err: any, config: ConnectionConfig): string {
  const message = String(err?.message ?? err ?? "");
  if (isTimeout(err)) return `The query took longer than ${QUERY_TIMEOUT_SECONDS} seconds and was stopped. Try a narrower question.`;
  if (err?.code === "INVALID_QUERY") return message;
  if (err?.code === "FAILED_PRECONDITION" && /index/i.test(message)) {
    // Firestore's message carries the link that creates the index.
    return `Firestore needs an index for this query. ${message}`;
  }
  if (err?.code === "INVALID_ARGUMENT") return `Firestore refused the query: ${message}`;
  return describeFirestoreError(err, config, "The query failed: ");
}
