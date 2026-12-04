"use client";

import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useUser } from "context/UserContext";
import { useCustomerSlug } from "context/CustomerSlugContext";
import { useParams } from "next/navigation";
import { supabase } from "@/lib/supabase-client";
import { safeDecodeURIComponent } from "@/lib/utils";
import { API_HEADERS } from "@/lib/api-headers";
import { PINNABLE_PANELS, pinnedFullWidth, type PinnablePanelId } from "@/lib/pinnable-panels";

export type PinnedPanel = {
  id: string;
  user_id: string;
  panel_id: string;
  source_dashboard: string;
  position: number;
  full_width: boolean;
  created_at: string;
};

const pinnedPanelsTable = () => supabase.schema("portal").from("pinned_panels");

// After the last one: one past the highest position, not the count (unpinning
// leaves gaps, so the count can repeat a position already taken).
const nextPositionAfter = (pins: PinnedPanel[] | undefined) =>
  (pins ?? []).reduce((max, p) => Math.max(max, p.position + 1), 0);

// The `customer` param shows up in two different formats depending on how
// it was reached — CustomerCard links use the raw clientName ("Spark
// Portal"), while the set-password redirect slugifies it ("Spark-Portal")
// — so compare both sides case-insensitively with spaces/hyphens folded
// together instead of requiring an exact match.
function normalizeSlug(value: string): string {
  return value.trim().toLowerCase().replaceAll(/[\s-]+/g, "-");
}

// Stakeholders see the customer's Dashboard (the same panels, order and
// widths) but can't change it — no pinning, unpinning, reordering or
// resizing. Viewing and approving is their part; the dashboard is the
// customer's (and admins').
export function useDashboardReadOnly(): boolean {
  const { profile } = useUser();
  return profile?.role === "stakeholder";
}

// Resolves whose pinned_panels row to read/write. When an admin/developer
// is viewing a specific customer's dashboard (via the Dashboards flow),
// that's the customer's own user record — `customerSlug` is the customer's
// clientName, not a user id, so it has to be looked up. A stakeholder reads
// the customer of the initiative in the URL (from their own assignments;
// read-only, see useDashboardReadOnly). Otherwise it's just the logged-in
// user's own dashboard.
export function usePinnedPanelsOwnerId(): string | undefined {
  const { profile } = useUser();
  const customerSlug = useCustomerSlug();
  const { slug: rawUrlSlug } = useParams<{ slug?: string }>();

  const { data: customerLookup } = useQuery({
    queryKey: ["customers"],
    queryFn: async () => {
      const res = await fetch(
        `${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/users?type=customers`,
        { headers: API_HEADERS },
      );
      if (!res.ok) throw new Error("Failed to fetch customers");
      return res.json();
    },
    enabled: !!customerSlug,
  });

  if (profile?.role === "stakeholder") {
    // The assignment for this initiative (a stakeholder can have several);
    // assignments.customer_id is the customer's user id.
    const urlSlug = rawUrlSlug ? normalizeSlug(safeDecodeURIComponent(rawUrlSlug)) : null;
    const assignments = profile.assignment_id ?? [];
    const forThisInitiative = assignments.find(
      (a) =>
        !!urlSlug &&
        [a.clientName, a.linear_slug].some((s) => !!s && normalizeSlug(s) === urlSlug),
    );
    return (forThisInitiative ?? assignments[0])?.customer_id;
  }

  if (!customerSlug) return profile?.id;

  return customerLookup?.find(
    (c: { clientName: string }) => normalizeSlug(c.clientName) === normalizeSlug(customerSlug),
  )?.id;
}

export function usePinnedPanels(userId: string | undefined) {
  return useQuery({
    queryKey: ["pinned-panels", userId],
    queryFn: async () => {
      const { data, error } = await pinnedPanelsTable()
        .select("*")
        .eq("user_id", userId)
        .order("position", { ascending: true })
        // Ties (from before positions were taken this way): in the order pinned.
        .order("created_at", { ascending: true });

      if (error) throw error;
      return data as PinnedPanel[];
    },
    enabled: !!userId,
  });
}

export function usePinPanel(userId: string | undefined) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({
      panelId,
      sourceDashboard,
    }: {
      panelId: string;
      sourceDashboard: string;
    }) => {
      if (!userId) throw new Error("Missing user id");

      const key = ["pinned-panels", userId];
      const existing = queryClient.getQueryData<PinnedPanel[]>(key);
      const row = {
        user_id: userId,
        panel_id: panelId,
        source_dashboard: sourceDashboard,
        position: nextPositionAfter(existing),
        // As wide as on its own page: ticket panels full width.
        full_width: pinnedFullWidth(panelId),
      };
      // In the list right away, so pinning another one before this one is
      // saved goes after it, in the order they were pinned.
      queryClient.setQueryData<PinnedPanel[]>(key, [
        ...(existing ?? []),
        { ...row, id: `pending-${panelId}`, created_at: new Date().toISOString() },
      ]);

      const { error } = await pinnedPanelsTable().insert(row);
      if (error) throw error;
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["pinned-panels", userId] });
    },
  });
}

export function useAddPanels(userId: string | undefined) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (panelIds: PinnablePanelId[]) => {
      if (!userId) throw new Error("Missing user id");

      const existing = queryClient.getQueryData<PinnedPanel[]>([
        "pinned-panels",
        userId,
      ]);
      const existingIds = new Set(existing?.map((p) => p.panel_id) ?? []);
      const toAdd = panelIds.filter((id) => !existingIds.has(id));
      if (toAdd.length === 0) return;

      const startPosition = nextPositionAfter(existing);
      const rows = toAdd.map((panelId, i) => ({
        user_id: userId,
        panel_id: panelId,
        source_dashboard: PINNABLE_PANELS[panelId].sourceDashboard,
        position: startPosition + i,
        full_width: pinnedFullWidth(panelId),
      }));

      const { error } = await pinnedPanelsTable().insert(rows);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["pinned-panels", userId] });
    },
  });
}

export function useReorderPinnedPanels(userId: string | undefined) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (orderedPanelIds: string[]) => {
      if (!userId) throw new Error("Missing user id");

      await Promise.all(
        orderedPanelIds.map((panelId, position) =>
          pinnedPanelsTable()
            .update({ position })
            .eq("user_id", userId)
            .eq("panel_id", panelId),
        ),
      );
    },
    onMutate: (orderedPanelIds: string[]) => {
      const previous = queryClient.getQueryData<PinnedPanel[]>([
        "pinned-panels",
        userId,
      ]);
      if (!previous) return { previous };

      const byPanelId = new Map(previous.map((p) => [p.panel_id, p]));
      const reordered = orderedPanelIds
        .map((panelId, position) => {
          const pin = byPanelId.get(panelId);
          return pin ? { ...pin, position } : undefined;
        })
        .filter((pin): pin is PinnedPanel => !!pin);

      queryClient.setQueryData(["pinned-panels", userId], reordered);
      return { previous };
    },
    onError: (_err, _vars, context) => {
      if (context?.previous) {
        queryClient.setQueryData(["pinned-panels", userId], context.previous);
      }
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["pinned-panels", userId] });
    },
  });
}

export function useTogglePanelWidth(userId: string | undefined) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({
      panelId,
      fullWidth,
    }: {
      panelId: string;
      fullWidth: boolean;
    }) => {
      if (!userId) throw new Error("Missing user id");

      const { error } = await pinnedPanelsTable()
        .update({ full_width: fullWidth })
        .eq("user_id", userId)
        .eq("panel_id", panelId);

      if (error) throw error;
    },
    onMutate: ({ panelId, fullWidth }) => {
      const previous = queryClient.getQueryData<PinnedPanel[]>([
        "pinned-panels",
        userId,
      ]);
      if (!previous) return { previous };

      const next = previous.map((p) =>
        p.panel_id === panelId ? { ...p, full_width: fullWidth } : p,
      );
      queryClient.setQueryData(["pinned-panels", userId], next);
      return { previous };
    },
    onError: (_err, _vars, context) => {
      if (context?.previous) {
        queryClient.setQueryData(["pinned-panels", userId], context.previous);
      }
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["pinned-panels", userId] });
    },
  });
}

export function useUnpinPanel(userId: string | undefined) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (panelId: string) => {
      if (!userId) throw new Error("Missing user id");

      const { error } = await pinnedPanelsTable()
        .delete()
        .eq("user_id", userId)
        .eq("panel_id", panelId);

      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["pinned-panels", userId] });
    },
  });
}
