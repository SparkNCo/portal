// @ts-nocheck
// Jira adapter — roadmap. Same operations and shapes as
// lib/tickets/linear/roadmap.ts; the mapping is in roadmapMap.ts.
import { TicketError, type TicketCustomer } from "../errors.ts";
import { jiraId, parseTicketId } from "../ids.ts";
import type { RoadmapAdapter } from "../linear/roadmap.ts";
import { jiraSession } from "./client.ts";
import { sprintToCycle } from "./map.ts";
import { portalStateName } from "./status.ts";
import { countReleaseTickets, mayBeRelease, type OtherMilestone, type ReleaseMilestone } from "../releases.ts";
import { GROUP_CATEGORY_ID, milestoneJql, roadmapCycle, roadmapIssue, roadmapProject, type RoadmapGroup } from "./roadmapMap.ts";

const PROJECTS_PER_PAGE = 10;
const ISSUES_PER_PAGE = 25;
const EMPTY_PAGE = { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } };

function nativeId(id: string): string {
  const parsed = parseTicketId(id);
  if (parsed.system !== "jira") throw new TicketError("That id doesn't belong to this customer's Jira.", 400);
  return parsed.nativeId;
}

function asPage(nodes: any[], nextPageToken: string | null) {
  return { nodes, pageInfo: { hasNextPage: !!nextPageToken, endCursor: nextPageToken } };
}

// `options.token` skips the Vault lookup (local scripts only).
export function jiraRoadmap(customer: TicketCustomer, options: { token?: string } = {}): RoadmapAdapter {
  const jira = jiraSession(customer, options);
  const inProject = () => `project = "${jira.projectKey}"`;
  const sprintJql = (cycleId: string) => `sprint = ${Number(nativeId(cycleId).replace(/^sprint:/, ""))}`;

  // One page of tickets for the roadmap's issue panel.
  async function issuePage(jql: string, after: string | null) {
    const [page, ctx] = await Promise.all([
      jira.searchPage(`${jql} ORDER BY created ASC`, await jira.issueFields(), ISSUES_PER_PAGE, after),
      jira.mapContext(),
    ]);
    return asPage(page.issues.map((issue: any) => roadmapIssue(issue, ctx)), page.nextPageToken);
  }

  return {
    // Epics of one group (by status category), with their milestones.
    async projects(group: RoadmapGroup, after: string | null) {
      const initiative = { id: jiraId(jira.customerId, jira.projectKey), projects: EMPTY_PAGE };
      const epicType = await jira.issueTypeFor("epic");
      if (!epicType) return { initiative };

      const page = await jira.searchPage(
        `${inProject()} AND issuetype = ${epicType.id} AND statusCategory = ${GROUP_CATEGORY_ID[group]} ORDER BY created ASC`,
        ["summary", "status", "duedate"],
        PROJECTS_PER_PAGE,
        after,
      );
      if (page.issues.length === 0) return { initiative };

      const ctx = await jira.mapContext();
      const keys = page.issues.map((e: any) => `"${e.key}"`).join(", ");
      const [children, versions] = await Promise.all([
        jira.searchAll(`parent in (${keys}) ORDER BY created ASC`, ["parent", "status", "fixVersions", ...(ctx.sprintField ? [ctx.sprintField] : [])], 500),
        jira.request("GET", `/rest/api/3/project/${encodeURIComponent(jira.projectKey)}/versions`),
      ]);
      const versionsById = new Map((versions ?? []).map((v: any) => [String(v.id), v]));
      const today = new Date().toISOString().slice(0, 10);

      const nodes = page.issues.map((epic: any) =>
        roadmapProject(epic, children.filter((c: any) => c.fields?.parent?.key === epic.key), versionsById, ctx, today),
      );
      return { initiative: { ...initiative, projects: asPage(nodes, page.nextPageToken) } };
    },

    // Every sprint of the project's board, as timeline columns.
    async cycles(_projectNodes: any[]) {
      const board = await jira.boardId();
      if (!board) return EMPTY_PAGE;

      const sprints: any[] = [];
      let startAt = 0;
      try {
        for (;;) {
          const page = await jira.request("GET", `/rest/agile/1.0/board/${board}/sprint?startAt=${startAt}&maxResults=50`);
          sprints.push(...(page?.values ?? []));
          if (page?.isLast !== false || !page?.values?.length) break;
          startAt += page.values.length;
        }
      } catch (err) {
        // Boards without sprints (Jira's "simple" boards with Sprints off) answer 400.
        if (err instanceof TicketError && err.status === 400) return EMPTY_PAGE;
        throw err;
      }
      return asPage(sprints.map((s) => roadmapCycle(s, jira.customerId)), null);
    },

    // { projectId (epic): ids of the given cycles (sprints) it has tickets in }.
    async projectCycles(projectIds: string[], cycleIds: string[]) {
      const ctx = await jira.mapContext();
      if (!ctx.sprintField) return {};
      const keys = projectIds.map((id) => `"${nativeId(id)}"`).join(", ");
      const sprints = cycleIds.map((id) => Number(nativeId(id).replace(/^sprint:/, ""))).filter(Number.isFinite);
      if (sprints.length === 0) return {};
      const issues = await jira.searchAll(
        `parent in (${keys}) AND sprint in (${sprints.join(", ")})`,
        ["parent", ctx.sprintField],
        1000,
      );
      const wanted = new Set(cycleIds);
      const found: Record<string, Set<string>> = {};
      for (const issue of issues) {
        const cycleId = sprintToCycle(issue.fields?.[ctx.sprintField], ctx.customerId)?.id;
        const epic = issue.fields?.parent?.key;
        if (epic && cycleId && wanted.has(cycleId)) {
          (found[jiraId(jira.customerId, epic)] ??= new Set()).add(cycleId);
        }
      }
      return Object.fromEntries(Object.entries(found).map(([id, cycles]) => [id, [...cycles]]));
    },

    async cycleIssues(cycleId: string, after: string | null, projectId: string | null, milestoneId: string | null) {
      const clauses = [inProject(), sprintJql(cycleId)];
      if (projectId) clauses.push(`parent = "${nativeId(projectId)}"`);
      if (milestoneId) clauses.push(milestoneJql(nativeId(milestoneId)));
      return await issuePage(clauses.join(" AND "), after);
    },

    // Jira's versions that start with a number. They're the whole project's
    // (not an epic's), so there's no project name. Apart, the unreleased ones
    // that don't (the warning for admins).
    async releases(): Promise<{ releases: ReleaseMilestone[]; others: OtherMilestone[] }> {
      const versions = await jira.request("GET", `/rest/api/3/project/${encodeURIComponent(jira.projectKey)}/versions`);
      const milestoneId = (versionId: string | number) => jiraId(jira.customerId, `version:${versionId}`);
      const base = (v: any) => ({
        id: milestoneId(v.id),
        name: v.name,
        projectName: null,
        url: `${jira.baseUrl}/projects/${encodeURIComponent(jira.projectKey)}/versions/${v.id}`,
        finished: !!v.released,
      });
      const current = (versions ?? []).filter((v: any) => !v.archived);
      const releases = current.filter((v: any) => mayBeRelease(v.name));
      const others = current.filter((v: any) => !v.released && !mayBeRelease(v.name)).map(base);
      if (releases.length === 0) return { releases: [], others };
      const issues = await jira.searchAll(
        `${inProject()} AND fixVersion in (${releases.map((v: any) => Number(v.id)).join(", ")})`,
        ["status", "fixVersions"],
        2000,
      );
      const tickets = issues.flatMap((issue: any) => {
        const state = portalStateName(issue.fields?.status);
        return (issue.fields?.fixVersions ?? []).map((v: any) => ({
          milestoneId: milestoneId(v.id),
          state,
          canceled: state === "Canceled",
        }));
      });
      return {
        releases: countReleaseTickets(releases.map((v: any) => ({ ...base(v), targetDate: v.releaseDate ?? null })), tickets),
        others,
      };
    },

    // SPA-776: the ids of a release's tickets that are Approved (to mark them Done).
    async approvedTicketIds(milestoneIds: string[]): Promise<string[]> {
      if (milestoneIds.length === 0) return [];
      const anyOf = milestoneIds.map((id) => `(${milestoneJql(nativeId(id))})`).join(" OR ");
      const issues = await jira.searchAll(`${inProject()} AND (${anyOf})`, ["status"], 2000);
      return issues
        .filter((issue: any) => portalStateName(issue.fields?.status) === "Approved")
        .map((issue: any) => jiraId(jira.customerId, issue.key));
    },

    async milestonesIssues(milestoneIds: string[], after: string | null, cycleId: string | null, projectId: string | null) {
      const anyOf = milestoneIds.map((id) => `(${milestoneJql(nativeId(id))})`).join(" OR ");
      const clauses = [inProject(), `(${anyOf})`];
      if (cycleId) clauses.push(sprintJql(cycleId));
      if (projectId) clauses.push(`parent = "${nativeId(projectId)}"`);
      return await issuePage(clauses.join(" AND "), after);
    },

    async milestoneIssues(milestoneId: string, after: string | null) {
      return await issuePage(`${inProject()} AND ${milestoneJql(nativeId(milestoneId))}`, after);
    },

    async projectIssues(projectId: string, after: string | null) {
      return await issuePage(`${inProject()} AND parent = "${nativeId(projectId)}"`, after);
    },
  };
}
