// @ts-nocheck
// Linear GraphQL for the roadmap (moved from roadmap/query.ts).

// Keep lean: nested `first: N` (projects → milestones → issues) multiplies
// Linear's query complexity, so every issue field is paid for many times over.
// The timeline only needs each issue's cycle (getCycleIds in ProjectRow.tsx);
// detail fields come from the on-demand queries below. To fit more projects,
// lower `issues(first: 25)` next (may miss cycles of later issues).
// `$filter` splits projects into active / completed / upcoming groups (by
// status name), so each group gets its own 10-per-page budget.
export const PROJECTS_QUERY = `
query Projects($initiativeId: String!, $after: String, $filter: ProjectFilter) {
  initiative(id: $initiativeId) {
    id
    projects(first: 10, after: $after, filter: $filter) {
      pageInfo {
        hasNextPage
        endCursor
      }
      nodes {
        id
        name
        targetDate
        projectMilestones(first: 5) {
          nodes {
            id
            name
            status
            targetDate
            issues(first: 25) {
              nodes {
                cycle {
                  id
                }
              }
            }
          }
        }
        status {
          name
          color
        }
      }
    }
  }
}
`;

// Any one project of the initiative, regardless of status — used to find the
// team for cycles when the active group happens to be empty.
// Every project of the initiative (any status): what a whole cycle's ticket
// list is narrowed to, since the team's cycle can hold other clients' work.
export const INITIATIVE_PROJECT_IDS_QUERY = `
query InitiativeProjectIds($initiativeId: String!, $after: String) {
  initiative(id: $initiativeId) {
    id
    projects(first: 100, after: $after) {
      nodes {
        id
      }
      pageInfo {
        hasNextPage
        endCursor
      }
    }
  }
}
`;

export const FIRST_PROJECT_QUERY = `
query FirstProject($initiativeId: String!) {
  initiative(id: $initiativeId) {
    id
    projects(first: 1) {
      nodes {
        id
      }
    }
  }
}
`;

// Cycles belong to teams, not projects. Separate from PROJECTS_QUERY so it
// runs once per team, not per project.
export const PROJECT_TEAM_QUERY = `
query GetProjectTeam($projectId: String!) {
  project(id: $projectId) {
    id
    name
    teams {
      nodes {
        id
        name
      }
    }
  }
}
`;

export const TEAM_CYCLES_QUERY = `
query GetTeamCycles($teamId: String!) {
  team(id: $teamId) {
    id
    name
    cycles(first: 100) {
      nodes {
        id
        number
        name
        startsAt
        endsAt
        isActive
        isPast
        isFuture
      }
      pageInfo {
        hasNextPage
        endCursor
      }
    }
  }
}
`;

// On cycle click: all issues in the cycle; `$filter` optionally narrows to a
// project and/or milestone.
export const CYCLE_ISSUES_QUERY = `
query CycleIssues($cycleId: String!, $after: String, $filter: IssueFilter) {
  cycle(id: $cycleId) {
    id
    number
    issues(first: 25, after: $after, filter: $filter) {
      nodes {
        id
        identifier
        title
        description
        priorityLabel
        estimate
        dueDate
        completedAt
        canceledAt
        createdAt
        state {
          name
        }
        cycle {
          id
          number
          name
          isActive
        }
        assignee {
          displayName
          email
        }
        creator {
          displayName
        }
        labels(last: 4) {
          nodes {
            name
          }
        }
      }
      pageInfo {
        hasNextPage
        endCursor
      }
    }
  }
}
`;

// Which of these cycles each project has tickets in (the project rows' bars).
// A flat list, so it doesn't multiply PROJECTS_QUERY's complexity.
export const PROJECT_CYCLES_QUERY = `
query ProjectCycles($filter: IssueFilter, $after: String) {
  issues(first: 250, filter: $filter, after: $after) {
    nodes {
      project { id }
      cycle { id }
    }
    pageInfo { hasNextPage endCursor }
  }
}
`;

// Every project's milestones (the release cards).
export const RELEASES_QUERY = `
query Releases($initiativeId: String!, $after: String) {
  initiative(id: $initiativeId) {
    projects(first: 25, after: $after) {
      pageInfo { hasNextPage endCursor }
      nodes {
        name
        url
        status { name type }
        projectMilestones(first: 50) {
          nodes { id name targetDate }
        }
      }
    }
  }
}
`;

// The state of their tickets, archived ones too: finished tickets get
// archived, and they still count as finished.
export const RELEASE_TICKETS_QUERY = `
query ReleaseTickets($filter: IssueFilter, $after: String) {
  issues(first: 250, filter: $filter, after: $after, includeArchived: true) {
    nodes {
      id
      trashed
      projectMilestone { id }
      state { name type }
    }
    pageInfo { hasNextPage endCursor }
  }
}
`;

// On release card click: the tickets of several milestones, whatever the
// project.
export const MILESTONES_ISSUES_QUERY = `
query MilestonesIssues($filter: IssueFilter, $after: String) {
  issues(first: 25, filter: $filter, after: $after) {
    nodes {
      id
      identifier
      title
      description
      priorityLabel
      estimate
      dueDate
      completedAt
      canceledAt
      createdAt
      project {
        id
        name
      }
      state {
        name
      }
      cycle {
        id
        number
        name
        isActive
      }
      assignee {
        displayName
        email
      }
      creator {
        displayName
      }
      labels(last: 4) {
        nodes {
          name
        }
      }
    }
    pageInfo {
      hasNextPage
      endCursor
    }
  }
}
`;

// On project header click: every issue in the project. Same field shape as
// the other issue queries so the results panel doesn't branch.
export const PROJECT_ISSUES_QUERY = `
query ProjectIssues($projectId: String!, $after: String) {
  project(id: $projectId) {
    id
    issues(first: 25, after: $after) {
      nodes {
        id
        identifier
        title
        description
        priorityLabel
        estimate
        dueDate
        completedAt
        canceledAt
        createdAt
        projectMilestone {
          id
        }
        state {
          name
        }
        cycle {
          id
          number
          name
          isActive
        }
        assignee {
          displayName
          email
        }
        creator {
          displayName
        }
        labels(last: 4) {
          nodes {
            name
          }
        }
      }
      pageInfo {
        hasNextPage
        endCursor
      }
    }
  }
}
`;

// Fetched when a milestone is clicked directly (no cycle selected) — every
// issue in that milestone across every cycle it spans.
export const MILESTONE_ISSUES_QUERY = `
query MilestoneIssues($milestoneId: String!, $after: String) {
  projectMilestone(id: $milestoneId) {
    id
    issues(first: 25, after: $after) {
      nodes {
        id
        identifier
        title
        description
        priorityLabel
        estimate
        dueDate
        completedAt
        canceledAt
        createdAt
        state {
          name
        }
        cycle {
          id
          number
          name
          isActive
        }
        assignee {
          displayName
          email
        }
        creator {
          displayName
        }
        labels(last: 4) {
          nodes {
            name
          }
        }
      }
      pageInfo {
        hasNextPage
        endCursor
      }
    }
  }
}
`;
