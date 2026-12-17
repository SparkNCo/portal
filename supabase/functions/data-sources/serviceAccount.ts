// A Google Cloud service account key (the JSON file the console downloads),
// as Firestore connections take it. It's the connection's secret: stored in
// Vault where other engines keep their password. No imports, so the unit
// tests can load it.

export type ServiceAccount = {
  projectId: string;
  clientEmail: string;
  privateKey: string;
  privateKeyId: string;
  tokenUri: string;
};

// Big enough for any key file; anything bigger isn't one.
export const MAX_SERVICE_ACCOUNT_CHARS = 20000;

const GOOGLE_TOKEN_URI = "https://oauth2.googleapis.com/token";

const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");

// The key's fields Query uses, or what's wrong with what was pasted.
export function parseServiceAccount(value: unknown): { account: ServiceAccount } | { error: string } {
  const raw = typeof value === "string" ? value.trim() : "";
  if (!raw) return { error: "Paste the service account key (JSON)" };
  if (raw.length > MAX_SERVICE_ACCOUNT_CHARS) return { error: "The service account key is too long to be one." };

  let json: any;
  try {
    json = JSON.parse(raw);
  } catch {
    return { error: "The service account key isn't valid JSON. Paste the whole file the Google Cloud console downloaded." };
  }
  if (!json || typeof json !== "object" || Array.isArray(json)) {
    return { error: "The service account key isn't valid JSON. Paste the whole file the Google Cloud console downloaded." };
  }
  if (json.type !== "service_account") {
    return { error: 'That isn\'t a service account key: its "type" should be "service_account".' };
  }

  const projectId = text(json.project_id);
  const clientEmail = text(json.client_email);
  const privateKey = typeof json.private_key === "string" ? json.private_key : "";
  if (!projectId) return { error: 'The service account key has no "project_id".' };
  if (!clientEmail) return { error: 'The service account key has no "client_email".' };
  if (!/-----BEGIN PRIVATE KEY-----[\s\S]+-----END PRIVATE KEY-----/.test(privateKey)) {
    return { error: 'The service account key has no "private_key".' };
  }

  // Only Google's own token endpoint: the key is never sent anywhere else.
  const tokenUri = text(json.token_uri) || GOOGLE_TOKEN_URI;
  if (tokenUri !== GOOGLE_TOKEN_URI) {
    return { error: `The service account key's "token_uri" must be ${GOOGLE_TOKEN_URI}.` };
  }

  return {
    account: { projectId, clientEmail, privateKey, privateKeyId: text(json.private_key_id), tokenUri },
  };
}
