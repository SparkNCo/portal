# AI Instructions (Non-Negotiable)

This repository is AI-governed. Follow these rules strictly.

## Core Principles
- Do NOT introduce new tooling
- Do NOT change the folder structure
- Prefer adding files over modifying existing ones
- If unsure, STOP and ASK

## Folder Ownership
- app/ → Next.js routes, layouts, providers only
- components/ → reusable UI only
- functions/ → backend services only
- prisma/ → database schema, migrations, generated Zod
- lib/ → shared clients and adapters (no business logic)
- workflows/ → system-level Mermaid diagrams
- tests/ → Playwright E2E tests

## Backend Rules
- Prisma may ONLY be imported inside functions/**
- Redis may ONLY be imported inside functions/**
- Business logic lives in functions/<service>/handlers

## API Rules
- Public API contracts use hand-written Zod schemas
- Prisma-generated Zod schemas are INTERNAL ONLY
- OpenAPI is generated from API Zod schemas only

## When Adding a New Service
- Follow functions/users as the reference
- Include handlers/, schemas/, diagrams/
- Export handlers from index.ts
- Add at least one Mermaid diagram

## Emails
- Email templates live in functions/email/templates
- Emails are sent ONLY from functions/email

## MCP Service
- The MCP TypeScript SDK (npm:@modelcontextprotocol/sdk) is an approved exception to "Do NOT introduce new tooling"; use it ONLY inside supabase/functions/mcp
- supabase/functions/mcp follows the functions/users layout: handlers/, schemas/, diagrams/, index.ts
- A new tool = a handler in handlers/ + its input/output schemas in schemas/ + an entry in TOOLS (mcp/index.ts); it is registered through registerTool (mcp/tools.ts)
- Every MCP tool MUST go through the shared authorization guard:
  - Callers are checked by authorize() (lib/authorizeCaller.ts) before any tool runs; do not bypass or re-implement it
  - Every tool declares its `roles`; tools/list only offers a tool to those roles (mcp/toolAccess.ts)
  - Tools resolve initiatives with initiativeFor (mcp/tools.ts); never read or write data by IDs the client sends without that check
- MCP is NOT part of containerized deployments: the Dockerfile ships the portal only and sets NEXT_PUBLIC_MCP_DISABLED=true, which hides the "Connected apps" panel; the local Docker Supabase (docker/supabase) serves mcp only for local testing
- See docs/MCP_FLOWS.md for the flows

If a requirement is ambiguous, ask before generating code.