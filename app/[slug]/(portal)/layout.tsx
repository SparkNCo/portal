"use client";
import { useEffect } from "react";
import { useParams, usePathname, useRouter } from "next/navigation";
import { toast } from "sonner";
import { useQuery } from "@tanstack/react-query";
import { AuthGate } from "@/components/auth-gate";
import { Sidebar } from "@/components/sidebar";
import { SidebarProvider, useSidebar } from "@/lib/sidebar-context";
import { useUser } from "context/UserContext";
import { CustomerSlugProvider } from "context/CustomerSlugContext";
import { safeDecodeURIComponent } from "@/lib/utils";
import { useSelectedProject } from "@/lib/selected-project-context";
import { checkSlugAccess } from "@/lib/route-access";
import { LoadingDataPanel } from "@/components/loader";
import { AccountNotSetUp } from "@/components/account-not-set-up";
import { ClientNotFound } from "@/components/client-not-found";
import { API_JSON_HEADERS } from "@/lib/api-headers";
import type React from "react";

function LayoutContent({ children }: { readonly children: React.ReactNode }) {
  const { isOpen, close } = useSidebar();
  const { profile, loading, profileStatus } = useUser();
  const { selectedProject } = useSelectedProject();
  const router = useRouter();
  const pathname = usePathname();
  const { slug: rawUrlSlug } = useParams<{ slug: string }>();
  const urlSlug = rawUrlSlug ? safeDecodeURIComponent(rawUrlSlug) : rawUrlSlug;

  // Who may open this initiative and page (lib/route-access.ts): admins any
  // initiative; customers their own; stakeholders and developers their
  // assignments. Some pages are role-specific (Developer: developers only;
  // Settings and Dashboard: not developers). Users without a usable profile/role see
  // "account not set up". Front-end only — the API doesn't check yet.
  const page = pathname.split("/")[2] ?? null;
  const access = loading ? null : checkSlugAccess(profile, urlSlug, selectedProject, page);
  const redirectTo = access?.kind === "redirect" ? access.to : null;
  const redirectReason = access?.kind === "redirect" ? access.reason : null;

  useEffect(() => {
    if (!redirectTo) return;
    // A ticket link to a page their role doesn't have (e.g. a developer
    // opening /{slug}/dashboard?issueId=…): their own page opens the same
    // ticket, so the link's params come along and it isn't an error.
    const linkParams = new URLSearchParams(window.location.search);
    const ticket = linkParams.get("ticket") ?? linkParams.get("issueId");
    if (redirectReason === "page" && ticket) {
      const carried = new URLSearchParams({ [linkParams.has("ticket") ? "ticket" : "issueId"]: ticket });
      const tab = linkParams.get("tab");
      if (tab) carried.set("tab", tab);
      router.replace(`${redirectTo}?${carried.toString()}`);
      return;
    }
    if (redirectReason === "page") {
      toast.error("That page isn't available for your role", {
        id: "slug-access-denied",
        description: "You've been taken to this initiative's main page.",
      });
    } else {
      toast.error("You don't have access to that initiative", {
        id: "slug-access-denied",
        description: "You've been redirected to your home page.",
      });
    }
    router.replace(redirectTo);
  }, [redirectTo, redirectReason, router]);

  const content = (
    <div className="min-h-dvh bg-background">
      <Sidebar />
      {isOpen && (
        <button
          type="button"
          aria-label="Close sidebar"
          className="fixed inset-0 z-30 bg-black/50 lg:hidden"
          onClick={close}
        />
      )}
      <main className="lg:pl-60">{children}</main>
    </div>
  );

  if (!access || access.kind === "redirect") return <LoadingDataPanel />;
  if (access.kind === "not-set-up") return <AccountNotSetUp loadFailed={profileStatus === "failed"} />;

  // An admin browsing a customer's routes (e.g. /lualink/...) needs a
  // CustomerSlugProvider with that customer's slug — without it, hooks
  // like usePinnedPanelsOwnerId() would fall back to the admin's own id
  // instead of the customer being viewed. Customers are their own owner, and
  // stakeholders resolve the customer from their assignment for the `[slug]`
  // (in usePinnedPanelsOwnerId itself), so this is admin-only.
  return profile?.role === "admin" ? (
    <CustomerSlugProvider value={urlSlug}>{content}</CustomerSlugProvider>
  ) : (
    content
  );
}

type ClientSummary = { clientName: string | null; linear_slug: string | null };

// Resolves the URL's client before the page renders, so a mistyped or
// outdated /{slug} shows a 404 instead of a page full of empty or failing
// panels. It runs after the sign-in check (AuthGate): a signed-out visitor is
// sent to log in whatever the slug, so they can't tell real clients from
// made-up ones. Matches the client's clientName (the route slug) or
// linear_slug (older links), ignoring case since stored slugs have mixed
// casing.
function ClientExistenceGate({ children }: { readonly children: React.ReactNode }) {
  const { slug: rawUrlSlug } = useParams<{ slug: string }>();
  const urlSlug = rawUrlSlug ? safeDecodeURIComponent(rawUrlSlug).trim().toLowerCase() : "";

  const { data: clients, isLoading, isError } = useQuery<ClientSummary[]>({
    queryKey: ["customers"],
    queryFn: async () => {
      const res = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/users?type=customers`, {
        headers: API_JSON_HEADERS,
      });
      if (!res.ok) throw new Error("Failed to fetch customers");
      return res.json();
    },
  });

  if (isLoading) return <LoadingDataPanel />;
  // If the lookup itself fails, don't block the page on it — the page's own
  // requests will surface the error.
  if (isError || !clients) return <>{children}</>;

  const exists = clients.some(
    (c) => c.clientName?.trim().toLowerCase() === urlSlug || c.linear_slug?.trim().toLowerCase() === urlSlug,
  );
  if (!exists) return <ClientNotFound slug={rawUrlSlug ? safeDecodeURIComponent(rawUrlSlug) : ""} />;
  return <>{children}</>;
}

export default function PortalLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <AuthGate>
      <ClientExistenceGate>
        <SidebarProvider>
          <LayoutContent>{children}</LayoutContent>
        </SidebarProvider>
      </ClientExistenceGate>
    </AuthGate>
  );
}
