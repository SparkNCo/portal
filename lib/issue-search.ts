import { getIssueCode } from "@/lib/utils";

// The ticket panels' search: part of the title or of the ticket code, any
// case. An empty search matches everything.
export function matchesIssueSearch(issue: { title: string; branchName: string }, search: string): boolean {
  const query = search.trim().toLowerCase();
  if (!query) {
    return true;
  }
  return issue.title.toLowerCase().includes(query) || getIssueCode(issue.branchName).toLowerCase().includes(query);
}
