"use client";

// SPA-620: where an MCP client (Claude…) asks to act as a portal user. Supabase
// Auth's OAuth server sends the user here with `?authorization_id=…` (its
// "authorization path", set in the Auth settings / docker-compose.portal.yml);
// they approve or deny, and Auth sends them back to the client: with a code
// it exchanges for a token, or with `error=access_denied` and no token.
//
// Signed out: AuthGate sends them to the login page and brings them back here
// afterwards (lib/login-redirect.ts).
//
// The token the client gets is the user's own session: the client can do
// what the user can do in the portal, no more (there are no narrower
// permissions to pick), so that's what the page says.

import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { CircleAlert, ShieldCheck } from "lucide-react";
import type { OAuthAuthorizationDetails } from "@supabase/supabase-js";
import { supabase } from "@/lib/supabase-client";
import { AuthGate } from "@/components/auth-gate";
import { SparkButton } from "@/components/ui/spark-button";
import { useUser } from "context/UserContext";
import { BrandLogo } from "@/components/shared/brand-logo";

type State =
  | { kind: "loading" }
  | { kind: "ready"; details: OAuthAuthorizationDetails }
  | { kind: "returning"; appName: string; approved: boolean }
  | { kind: "error"; message: string };

const ROLE_LABEL: Record<string, string> = {
  admin: "an admin",
  developer: "a developer",
  customer: "a customer",
  stakeholder: "a stakeholder",
};

// Only the host: enough to recognize where they'll be sent, without a long URL.
const hostOf = (url: string | undefined) => {
  try {
    return url ? new URL(url).host : null;
  } catch {
    return null;
  }
};

// One request for an authorization's details, shared by every load of the
// page for it. Fetching them can use the authorization up (Auth approves an
// app the user approved before right then), so a second fetch for the same
// id fails, "authorization request cannot be processed". React runs the
// effect twice in development (Strict Mode), and the first answer, the good
// one, was being dropped for the second.
type DetailsRequest = ReturnType<typeof supabase.auth.oauth.getAuthorizationDetails>;
const detailsRequests = new Map<string, DetailsRequest>();
function authorizationDetails(authorizationId: string): DetailsRequest {
  let request = detailsRequests.get(authorizationId);
  if (!request) {
    request = supabase.auth.oauth.getAuthorizationDetails(authorizationId);
    detailsRequests.set(authorizationId, request);
  }
  return request;
}

function Consent() {
  const authorizationId = useSearchParams().get("authorization_id");
  const { user, profile } = useUser();
  const [state, setState] = useState<State>({ kind: "loading" });
  const [deciding, setDeciding] = useState<"approve" | "deny" | null>(null);

  useEffect(() => {
    if (!authorizationId) {
      setState({ kind: "error", message: "This link is missing its authorization request. Start connecting again from the app." });
      return;
    }
    let cancelled = false;
    authorizationDetails(authorizationId).then(({ data, error }) => {
      if (cancelled) return;
      if (error || !data) {
        setState({
          kind: "error",
          message: "This authorization request has expired or isn't valid anymore. Start connecting again from the app.",
        });
        return;
      }
      // Approved before: Auth already has where to send them back. That answer
      // carries only `redirect_url`, no `client`.
      if (data.redirect_url) {
        setState({ kind: "returning", appName: data.client?.name || "the app", approved: true });
        globalThis.location.assign(data.redirect_url);
        return;
      }
      setState({ kind: "ready", details: data });
    });
    return () => {
      cancelled = true;
    };
  }, [authorizationId]);

  const decide = async (details: OAuthAuthorizationDetails, approve: boolean) => {
    setDeciding(approve ? "approve" : "deny");
    const options = { skipBrowserRedirect: true };
    const { data, error } = approve
      ? await supabase.auth.oauth.approveAuthorization(details.authorization_id, options)
      : await supabase.auth.oauth.denyAuthorization(details.authorization_id, options);
    if (error || !data?.redirect_url) {
      setDeciding(null);
      setState({ kind: "error", message: "Couldn't send your answer. Please try again from the app." });
      return;
    }
    setState({ kind: "returning", appName: details.client.name || "the app", approved: approve });
    globalThis.location.assign(data.redirect_url);
  };

  let content: React.ReactNode;
  if (state.kind === "loading") {
    content = <p className="text-sm text-muted-foreground text-center">Loading the request…</p>;
  } else if (state.kind === "error") {
    content = (
      <div className="text-center space-y-4">
        <div className="flex items-center justify-center w-12 h-12 rounded-full bg-destructive/10 mx-auto">
          <CircleAlert className="h-5 w-5 text-destructive" aria-hidden="true" />
        </div>
        <p className="text-sm text-muted-foreground">{state.message}</p>
      </div>
    );
  } else if (state.kind === "returning") {
    content = (
      <p className="text-sm text-muted-foreground text-center">
        {state.approved ? "Access granted." : "Access denied."} Taking you back to {state.appName}…
      </p>
    );
  } else {
    const { details } = state;
    const appName = details.client.name || "An app";
    const appHost = hostOf(details.client.uri);
    const role = ROLE_LABEL[profile?.role ?? ""];
    content = (
      <>
        <div className="space-y-2 text-center">
          {details.client.logo_uri && (
            <img src={details.client.logo_uri} alt="" className="w-10 h-10 object-contain mx-auto rounded" />
          )}
          <h1 className="text-xl font-semibold text-foreground">
            {appName} wants to use your Spark &amp; Co portal account
          </h1>
          {appHost && <p className="text-sm text-muted-foreground">{appHost}</p>}
        </div>

        <div className="rounded-md border border-border bg-surface p-4 space-y-3">
          <div className="flex items-start gap-3">
            <ShieldCheck className="h-4 w-4 mt-0.5 shrink-0 text-primary" aria-hidden="true" />
            <div className="space-y-2 text-sm">
              <p className="text-foreground">
                It will act as you{role ? `, ${role}` : ""}, with the same access you have in the portal. Through the
                portal&apos;s tools it can:
              </p>
              <ul className="list-disc pl-4 space-y-1 text-muted-foreground">
                <li>See your account and the projects, tickets, tests and documents you can see.</li>
                <li>Make changes you could make, like changing a ticket&apos;s status or approving a test.</li>
              </ul>
              <p className="text-muted-foreground">
                It stays connected until you disconnect it from the app.
              </p>
            </div>
          </div>
        </div>

        <p className="text-xs text-muted-foreground text-center">
          Signed in as <span className="text-foreground">{details.user.email || user?.email}</span>
        </p>

        <div className="flex gap-3">
          <SparkButton
            variant="default"
            className="flex-1"
            disabled={deciding !== null}
            onClick={() => decide(details, false)}
          >
            {deciding === "deny" ? "Denying…" : "Deny"}
          </SparkButton>
          <SparkButton
            variant="primary"
            className="flex-1"
            disabled={deciding !== null}
            onClick={() => decide(details, true)}
          >
            {deciding === "approve" ? "Approving…" : "Approve"}
          </SparkButton>
        </div>
      </>
    );
  }

  return (
    <div className="flex min-h-screen w-full items-center justify-center bg-background p-4">
      <div className="w-full max-w-md rounded-lg bg-background border border-border p-8 shadow-xl space-y-6">
        <BrandLogo surface="background" className="w-16 h-16 object-contain mx-auto" />
        {content}
      </div>
    </div>
  );
}

export default function OAuthConsentPage() {
  return (
    <AuthGate>
      <Suspense fallback={null}>
        <Consent />
      </Suspense>
    </AuthGate>
  );
}
