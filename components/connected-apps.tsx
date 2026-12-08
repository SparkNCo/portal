"use client";

// SPA-622: "Connected apps", in the sidebar under the user's email (the
// profile area; stakeholders can't open Settings). Where to find the URL that
// connects Claude to the portal, and the apps the user connected (approved on
// app/oauth/consent), each of which they can cut off.
//
// Revoking goes to Supabase Auth's OAuth server (revokeGrant): the app's
// sessions end at once, so its next tool call gets a 401 and its refresh
// token stops working; to use it again the user connects it again.
//
// Only for customers and stakeholders, and only where this deployment offers
// the MCP server (lib/mcp.ts); the sidebar checks before rendering it.

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Copy, Plug } from "lucide-react";
import { toast } from "sonner";
import type { OAuthGrant } from "@supabase/supabase-js";
import { supabase } from "@/lib/supabase-client";
import { mcpServerUrl } from "@/lib/mcp";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { SparkButton } from "@/components/ui/spark-button";

const GRANTS_KEY = ["oauth-grants"];

const hostOf = (url: string | undefined) => {
  try {
    return url ? new URL(url).host : null;
  } catch {
    return null;
  }
};

const connectedOn = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });

function CopyUrl({ url }: Readonly<{ url: string }>) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error("Couldn't copy. Select the URL and copy it instead.");
    }
  };
  return (
    <div className="flex items-center gap-2">
      <code className="min-w-0 flex-1 truncate rounded-md border border-border bg-surface px-3 py-2 smalltext text-foreground select-all">
        {url}
      </code>
      <SparkButton
        variant="default"
        onClick={copy}
        className="inline-flex shrink-0 items-center"
        aria-label="Copy the connector URL"
      >
        {copied ? <Check className="h-4 w-4" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />}
        <span className="ml-1.5">{copied ? "Copied" : "Copy"}</span>
      </SparkButton>
    </div>
  );
}

function AppRow({ grant }: Readonly<{ grant: OAuthGrant }>) {
  const queryClient = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const name = grant.client.name || "Unnamed app";
  const host = hostOf(grant.client.uri);

  const revoke = useMutation({
    mutationFn: async () => {
      const { error } = await supabase.auth.oauth.revokeGrant({ clientId: grant.client.id });
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success(`${name} can't use your account anymore.`);
      queryClient.invalidateQueries({ queryKey: GRANTS_KEY });
    },
    onError: () => {
      setConfirming(false);
      toast.error(`Couldn't disconnect ${name}. Please try again.`);
    },
  });

  return (
    <li className="flex items-center gap-3 rounded-md border border-surface-line bg-surface-raised px-3 py-2.5">
      {grant.client.logo_uri ? (
        <img src={grant.client.logo_uri} alt="" className="h-8 w-8 shrink-0 rounded object-contain" />
      ) : (
        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded bg-muted">
          <Plug className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
        </div>
      )}
      <div className="min-w-0 flex-1">
        <p className="smalltext font-medium text-foreground truncate">{name}</p>
        <p className="smalltext text-muted-foreground truncate">
          {host ? `${host} · ` : ""}Connected {connectedOn(grant.granted_at)}
        </p>
      </div>
      {confirming ? (
        <div className="flex shrink-0 items-center gap-2">
          <SparkButton variant="default" disabled={revoke.isPending} onClick={() => setConfirming(false)}>
            Cancel
          </SparkButton>
          <SparkButton variant="primary" disabled={revoke.isPending} onClick={() => revoke.mutate()}>
            {revoke.isPending ? "Revoking…" : "Revoke"}
          </SparkButton>
        </div>
      ) : (
        <SparkButton variant="default" className="shrink-0" onClick={() => setConfirming(true)}>
          Revoke
        </SparkButton>
      )}
    </li>
  );
}

function ConnectedAppsPanel() {
  const url = mcpServerUrl();
  const grants = useQuery({
    queryKey: GRANTS_KEY,
    queryFn: async () => {
      const { data, error } = await supabase.auth.oauth.listGrants();
      if (error) throw error;
      return data ?? [];
    },
  });

  let list: React.ReactNode;
  if (grants.isLoading) {
    list = <p className="smalltext text-muted-foreground">Loading…</p>;
  } else if (grants.isError) {
    list = (
      <p className="smalltext text-muted-foreground">
        Couldn&apos;t load your connected apps.{" "}
        <button type="button" className="text-primary hover:underline" onClick={() => grants.refetch()}>
          Try again
        </button>
      </p>
    );
  } else if (grants.data?.length === 0) {
    list = <p className="smalltext text-muted-foreground">No apps connected yet.</p>;
  } else {
    list = (
      <ul className="space-y-2">
        {grants.data?.map((grant) => <AppRow key={grant.client.id} grant={grant} />)}
      </ul>
    );
  }

  return (
    <div className="space-y-6">
      <section className="space-y-2">
        <h3 className="smalltext font-semibold text-foreground">Connect Claude</h3>
        <CopyUrl url={url} />
        <ul className="list-disc pl-4 space-y-1 smalltext text-muted-foreground">
          <li>
            <span className="text-foreground">Claude (web or desktop):</span> Settings → Connectors → Add custom
            connector, and paste the URL.
          </li>
          <li>
            <span className="text-foreground">Claude Code:</span>{" "}
            <code className="text-foreground">claude mcp add --transport http portal {url}</code>
          </li>
        </ul>
        <p className="smalltext text-muted-foreground">
          You&apos;ll sign in to the portal and approve it. It can then do what you can do in the portal.
        </p>
      </section>

      <section className="space-y-2">
        <h3 className="smalltext font-semibold text-foreground">Connected apps</h3>
        {list}
        <p className="smalltext text-muted-foreground">
          Revoking an app cuts it off right away; to use it again, connect it again.
        </p>
      </section>
    </div>
  );
}

// The sidebar entry and its dialog. Render it only where showConnectedApps
// (lib/mcp.ts) allows.
export function ConnectedAppsButton({ className = "" }: Readonly<{ className?: string }>) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={`flex w-full items-center gap-2 rounded-md px-3 py-2 smalltext text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-foreground ${className}`}
      >
        <Plug className="h-4 w-4" aria-hidden="true" />
        Connected apps
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        {/* At most 90% of the screen's height: the title stays put and the
            rest scrolls, so a short screen (or many connected apps) never
            pushes it off-screen. */}
        <DialogContent className="flex flex-col w-[95vw] sm:w-full sm:max-w-lg max-h-[90vh] overflow-hidden">
          <DialogHeader className="shrink-0">
            <DialogTitle>Connected apps</DialogTitle>
            <DialogDescription className="smalltext">
              Use the portal from Claude and other AI apps, and manage the ones you&apos;ve connected.
            </DialogDescription>
          </DialogHeader>
          {/* Mounted only while open: the list is fetched when it's looked at. */}
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain custom-scrollbar -mx-6 px-6">{open && <ConnectedAppsPanel />}</div>
        </DialogContent>
      </Dialog>
    </>
  );
}
