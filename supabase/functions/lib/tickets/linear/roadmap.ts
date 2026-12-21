// @ts-nocheck
// Linear adapter — roadmap. The code roadmap/index.ts used to run inline,
// unchanged in behaviour. Shapes (which the timeline is built on):
//   projects(group, after) → { initiative: { id, projects: { pageInfo, nodes } } }
//   cycles(projectNodes)   → { nodes, pageInfo }
//   *Issues(...)           → { nodes, pageInfo }
import { TicketError, type TicketCustomer } from "../errors.ts";
import { countReleaseTickets, mayBeRelease, type OtherMilestone, type ReleaseMilestone } from "../releases.ts";
import { linearRequest } from "./client.ts";
import {
  CYCLE_ISSUES_QUERY,
  FIRST_PROJECT_QUERY,
  INITIATIVE_PROJECT_IDS_QUERY,
  MILESTONE_ISSUES_QUERY,
  PROJECT_ISSUES_QUERY,
  PROJECT_TEAM_QUERY,
  PROJECTS_QUERY,
  PROJECT_CYCLES_QUERY,
  RELEASES_QUERY,
  RELEASE_TICKETS_QUERY,
  MILESTONES_ISSUES_QUERY,
  TEAM_CYCLES_QUERY,
} from "./roadmapQueries.ts";

export type ProjectGroup = "active" | "completed" | "upcoming";

const EMPTY_PAGE = { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } };

// Linear project status names that get their own collapsed divider in the
// timeline. Each group is fetched as a separate call so it has its own
// 10-per-page budget instead of sharing one with active projects.
const COMPLETED_STATUS = "In Production";
const UPCOMING_STATUS = "Backlog";

function projectFilterForGroup(group: ProjectGroup) {
  if (group === "completed") return { status: { name: { eq: COMPLETED_STATUS } } };
  if (group === "upcoming") return { status: { name: { eq: UPCOMING_STATUS } } };
  return { status: { name: { nin: [COMPLETED_STATUS, UPCOMING_STATUS] } } };
}

// `customer` is null for requests that only carry a cycle/project/milestone id.
// The cursor of the next page, or null on the last one.
const nextCursor = (connection: any): string | null =>
  connection?.pageInfo?.hasNextPage ? connection.pageInfo.endCursor : null;

// The project is over: In Production, completed or canceled.
const isFinishedProject = (project: any): boolean =>
  project.status?.name === COMPLETED_STATUS || ["completed", "canceled"].includes(project.status?.type);

type UncountedRelease = Omit<ReleaseMilestone, "total" | "closed">;

// Every milestone of the initiative's projects: the ones that start with a
// number (releases), and apart the rest, of projects that aren't over.
async function releaseMilestones(initiativeId: string): Promise<{ milestones: UncountedRelease[]; others: OtherMilestone[] }> {
  const milestones: UncountedRelease[] = [];
  const others: OtherMilestone[] = [];
  let after: string | null = null;
  do {
    const data = await linearRequest(RELEASES_QUERY, { initiativeId, after });
    const projects = data?.initiative?.projects;
    for (const project of projects?.nodes ?? []) {
      sortProjectMilestones(project, milestones, others);
    }
    after = nextCursor(projects);
  } while (after);
  return { milestones, others };
}

// One project's milestones into releases or others (not those of a finished
// project: nobody renames them any more).
function sortProjectMilestones(project: any, milestones: UncountedRelease[], others: OtherMilestone[]): void {
  const finished = isFinishedProject(project);
  for (const m of project.projectMilestones?.nodes ?? []) {
    const base = { id: m.id, name: m.name, projectName: project.name, url: project.url ?? null, finished };
    if (mayBeRelease(m.name)) {
      milestones.push({ ...base, targetDate: m.targetDate ?? null });
    } else if (!finished) {
      others.push(base);
    }
  }
}

// The tickets of these milestones, as countReleaseTickets needs them; trashed
// ones and those without a milestone left out.
async function releaseTickets(milestoneIds: string[]): Promise<{ id: string; milestoneId: string; state: string; canceled: boolean }[]> {
  const tickets: { id: string; milestoneId: string; state: string; canceled: boolean }[] = [];
  let after: string | null = null;
  do {
    const data = await linearRequest(RELEASE_TICKETS_QUERY, {
      filter: { projectMilestone: { id: { in: milestoneIds } } },
      after,
    });
    for (const issue of data?.issues?.nodes ?? []) {
      if (issue.trashed || !issue.projectMilestone?.id) continue;
      tickets.push({
        id: issue.id,
        milestoneId: issue.projectMilestone.id,
        state: issue.state?.name ?? "",
        canceled: ["canceled", "duplicate"].includes(issue.state?.type),
      });
    }
    after = nextCursor(data?.issues);
  } while (after);
  return tickets;
}

export function linearRoadmap(customer: TicketCustomer | null) {
  function initiativeId(): string {
    if (!customer?.linear_slug) throw new TicketError("No Linear initiative configured", 400);
    return customer.linear_slug;
  }

  return {
    async projects(group: ProjectGroup, after: string | null) {
      const id = initiativeId();
      const data = await linearRequest(PROJECTS_QUERY, { initiativeId: id, after, filter: projectFilterForGroup(group) });
      if (!data?.initiative) console.error("[roadmap] no initiative found for id", id);
      return data;
    },

    // Cycles belong to a team, not a project — resolve the first project's
    // team, then fetch that team's full cycle list. Every project in an
    // initiative typically shares one team. If the active group is empty,
    // any project of the initiative is used instead.
    async cycles(projectNodes: any[]) {
      let firstProjectId = projectNodes[0]?.id;
      if (!firstProjectId) {
        const anyProject = await linearRequest(FIRST_PROJECT_QUERY, { initiativeId: initiativeId() });
        firstProjectId = anyProject?.initiative?.projects?.nodes?.[0]?.id;
      }
      if (!firstProjectId) return EMPTY_PAGE;

      const teamData = await linearRequest(PROJECT_TEAM_QUERY, { projectId: firstProjectId });
      const teamId = teamData?.project?.teams?.nodes?.[0]?.id;
      if (!teamId) {
        console.error("[roadmap] no team found for project", firstProjectId);
        return EMPTY_PAGE;
      }

      const cyclesData = await linearRequest(TEAM_CYCLES_QUERY, { teamId });
      return cyclesData?.team?.cycles ?? EMPTY_PAGE;
    },

    // { projectId: ids of the given cycles it has tickets in }. Canceled
    // tickets aren't work, so they don't count.
    async projectCycles(projectIds: string[], cycleIds: string[]) {
      const found: Record<string, Set<string>> = {};
      let after: string | null = null;
      do {
        const data = await linearRequest(PROJECT_CYCLES_QUERY, {
          filter: {
            project: { id: { in: projectIds } },
            cycle: { id: { in: cycleIds } },
            state: { type: { neq: "canceled" } },
          },
          after,
        });
        for (const issue of data?.issues?.nodes ?? []) {
          if (issue.project?.id && issue.cycle?.id) {
            const cycles = found[issue.project.id] ?? new Set<string>();
            cycles.add(issue.cycle.id);
            found[issue.project.id] = cycles;
          }
        }
        after = data?.issues?.pageInfo?.hasNextPage ? data.issues.pageInfo.endCursor : null;
      } while (after);
      return Object.fromEntries(Object.entries(found).map(([id, cycles]) => [id, [...cycles]]));
    },

    // A cycle clicked: its issues, optionally narrowed to a project and/or
    // milestone. A whole cycle (its column header) is narrowed to the
    // initiative's projects: cycles are the team's, and a team can hold other
    // clients' projects too.
    async cycleIssues(cycleId: string, after: string | null, projectId: string | null, milestoneId: string | null) {
      const filter: Record<string, unknown> = {};
      if (projectId) filter.project = { id: { eq: projectId } };
      if (milestoneId) filter.projectMilestone = { id: { eq: milestoneId } };
      if (!projectId && !milestoneId) {
        const projectIds: string[] = [];
        let projectsAfter: string | null = null;
        do {
          const data = await linearRequest(INITIATIVE_PROJECT_IDS_QUERY, { initiativeId: initiativeId(), after: projectsAfter });
          const projects = data?.initiative?.projects;
          for (const project of projects?.nodes ?? []) projectIds.push(project.id);
          projectsAfter = nextCursor(projects);
        } while (projectsAfter);
        if (projectIds.length === 0) return EMPTY_PAGE;
        filter.project = { id: { in: projectIds } };
      }
      const data = await linearRequest(CYCLE_ISSUES_QUERY, { cycleId, after, filter: Object.keys(filter).length ? filter : null });
      return data?.cycle?.issues ?? EMPTY_PAGE;
    },

    // The milestones that start with a number, in every project, with how many
    // tickets they have and how many are finished (the release cards). Apart,
    // the rest of them in projects that aren't over (the warning for admins).
    async releases(): Promise<{ releases: ReleaseMilestone[]; others: OtherMilestone[] }> {
      const { milestones, others } = await releaseMilestones(initiativeId());
      if (milestones.length === 0) return { releases: [], others };
      const tickets = await releaseTickets(milestones.map((m) => m.id));
      return { releases: countReleaseTickets(milestones, tickets), others };
    },

    // SPA-776: the ids of a release's tickets that are Approved (to mark them Done).
    async approvedTicketIds(milestoneIds: string[]): Promise<string[]> {
      if (milestoneIds.length === 0) return [];
      const tickets = await releaseTickets(milestoneIds);
      return tickets.filter((t) => t.state === "Approved").map((t) => t.id);
    },

    // A release clicked: the tickets of all its milestones, optionally
    // narrowed to a cycle and/or project.
    async milestonesIssues(milestoneIds: string[], after: string | null, cycleId: string | null, projectId: string | null) {
      const filter: Record<string, unknown> = { projectMilestone: { id: { in: milestoneIds } } };
      if (cycleId) filter.cycle = { id: { eq: cycleId } };
      if (projectId) filter.project = { id: { eq: projectId } };
      const data = await linearRequest(MILESTONES_ISSUES_QUERY, { filter, after });
      return data?.issues ?? EMPTY_PAGE;
    },

    // A milestone clicked (no cycle): every issue in it.
    async milestoneIssues(milestoneId: string, after: string | null) {
      const data = await linearRequest(MILESTONE_ISSUES_QUERY, { milestoneId, after });
      return data?.projectMilestone?.issues ?? EMPTY_PAGE;
    },

    // A project header clicked (no cycle/milestone): every issue in the project.
    async projectIssues(projectId: string, after: string | null) {
      const data = await linearRequest(PROJECT_ISSUES_QUERY, { projectId, after });
      return data?.project?.issues ?? EMPTY_PAGE;
    },
  };
}

export type RoadmapAdapter = ReturnType<typeof linearRoadmap>;
