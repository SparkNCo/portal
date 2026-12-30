// portal.issue_updates tracks who/when an issue was last changed (Tests,
// Decisions, Design, Demo, or an issue edit), and separately its last status
// change. portal.issue_views tracks each
// user's own last-viewed timestamp per issue, so "has an unseen update" is
// computed per-user by comparing the two (see use-issue-update-badge.ts).
function restHeaders(extra: Record<string, string> = {}) {
  return {
    "Content-Type": "application/json",
    apikey: Deno.env.get("SERVICE_SECRET_KEY")!,
    Authorization: `Bearer ${Deno.env.get("SERVICE_SECRET_KEY")!}`,
    "Content-Profile": "portal",
    ...extra,
  };
}

// The ticket modal tab a change was made in (IssueDetailTab on the frontend):
// the card's "Recently updated" badge opens the ticket there.
export type IssueUpdateTab = "description" | "chat" | "decisions" | "tests" | "design" | "demo";

export async function markIssueUpdated(issueId: string, updatedBy: string, tab: IssueUpdateTab): Promise<void> {
  const supabaseUrl = Deno.env.get("PROJECT_URL")!;
  const updatedAt = new Date().toISOString();

  try {
    // The ticket's last change (the card's badge) and, apart, the last change
    // of this tab (SPA-766: the modal's dot on each tab).
    await Promise.all([
      fetch(`${supabaseUrl}/rest/v1/issue_updates?on_conflict=issue_id`, {
        method: "POST",
        headers: restHeaders({ Prefer: "resolution=merge-duplicates" }),
        body: JSON.stringify({
          issue_id: issueId,
          updated_by: updatedBy,
          updated_at: updatedAt,
          seen: false,
          // Always sent, so it's the last change's tab (the upsert only
          // overwrites the columns it's given).
          tab,
        }),
      }),
      fetch(`${supabaseUrl}/rest/v1/issue_tab_updates?on_conflict=issue_id,tab`, {
        method: "POST",
        headers: restHeaders({ Prefer: "resolution=merge-duplicates" }),
        body: JSON.stringify({ issue_id: issueId, tab, updated_at: updatedAt, updated_by: updatedBy }),
      }),
    ]);
  } catch (err) {
    console.error("[markIssueUpdated] failed (non-fatal):", err);
  }
}

// A user opened one tab of a ticket (SPA-766): its dot goes away for them.
export async function markIssueTabViewed(issueId: string, userId: string, tab: IssueUpdateTab): Promise<void> {
  const supabaseUrl = Deno.env.get("PROJECT_URL")!;

  try {
    await fetch(`${supabaseUrl}/rest/v1/issue_tab_views?on_conflict=issue_id,user_id,tab`, {
      method: "POST",
      headers: restHeaders({ Prefer: "resolution=merge-duplicates" }),
      body: JSON.stringify({ issue_id: issueId, user_id: userId, tab, viewed_at: new Date().toISOString() }),
    });
  } catch (err) {
    console.error("[markIssueTabViewed] failed (non-fatal):", err);
  }
}

// A status change, kept apart from the other changes (its own columns) so the
// badge shows it as a plain dot, and it never hides an unseen comment.
export async function markIssueStatusChanged(issueId: string, changedBy: string): Promise<void> {
  const supabaseUrl = Deno.env.get("PROJECT_URL")!;

  try {
    await fetch(`${supabaseUrl}/rest/v1/issue_updates?on_conflict=issue_id`, {
      method: "POST",
      headers: restHeaders({ Prefer: "resolution=merge-duplicates" }),
      body: JSON.stringify({
        issue_id: issueId,
        status_changed_by: changedBy,
        status_changed_at: new Date().toISOString(),
      }),
    });
  } catch (err) {
    console.error("[markIssueStatusChanged] failed (non-fatal):", err);
  }
}

// One ticket (opened) or several ("Mark all as seen").
export async function markIssuesViewed(issueIds: string[], userId: string): Promise<void> {
  const supabaseUrl = Deno.env.get("PROJECT_URL")!;
  const viewedAt = new Date().toISOString();

  try {
    await fetch(`${supabaseUrl}/rest/v1/issue_views?on_conflict=issue_id,user_id`, {
      method: "POST",
      headers: restHeaders({ Prefer: "resolution=merge-duplicates" }),
      body: JSON.stringify(
        issueIds.map((issueId) => ({ issue_id: issueId, user_id: userId, viewed_at: viewedAt })),
      ),
    });
  } catch (err) {
    console.error("[markIssuesViewed] failed (non-fatal):", err);
  }
}
