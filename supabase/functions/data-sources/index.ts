// @ts-nocheck
// Query (SPA-487..492): the client databases connected to the portal.
//   GET    /data-sources?slug=   — the client's connections
//   POST   /data-sources/test    — try a connection's details without saving
//   POST   /data-sources         — save a new connection (tested first)
//   PATCH  /data-sources/:id     — edit one (tested first)
//   DELETE /data-sources/:id     — remove one
//   POST   /data-sources/:id/refresh-structure — read its structure again
//   GET    /data-sources/:id/structure — the structure last read
// Everyone who can open the client's pages lists, adds and views them;
// editing, deleting and refreshing one is for admins and whoever added it
// (clientAccess.ts). Checked from the session token — never from the body.
import { serveWithCors } from "../utils/serve.ts";
import { resolveCaller } from "../users/resolveCaller.ts";
import { handleCreateDataSource, handleTestConnection } from "./createDataSource.ts";
import {
  findDataSource,
  handleDeleteDataSource,
  handleGetStructure,
  handleListDataSources,
  handleRefreshStructure,
  handleUpdateDataSource,
} from "./manageDataSources.ts";
import { canManage, canQueryCustomer, noAccess } from "./clientAccess.ts";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Requests on one connection: /data-sources/:id[/action].
async function routeConnection(req: Request, caller, id: string, action: string | undefined): Promise<Response | null> {
  if (!UUID_RE.test(id)) {
    return null;
  }

  const dataSource = await findDataSource(id);
  if (!dataSource) {
    // Anyone but an admin gets the same answer as for another client's.
    return caller.role === "admin" ? Response.json({ error: "Connection not found" }, { status: 404 }) : noAccess();
  }
  if (!(await canQueryCustomer(caller, dataSource.customer_id))) {
    return noAccess();
  }

  if (action === "structure" && req.method === "GET") {
    return await handleGetStructure(dataSource);
  }
  if (!canManage(caller, dataSource)) {
    return Response.json({ error: "Only an admin or whoever added this connection can change it" }, { status: 403 });
  }
  if (action === "refresh-structure" && req.method === "POST") {
    return await handleRefreshStructure(dataSource);
  }
  if (action) {
    return null;
  }
  if (req.method === "PATCH") {
    return await handleUpdateDataSource(dataSource, req);
  }
  if (req.method === "DELETE") {
    return await handleDeleteDataSource(dataSource);
  }
  return null;
}

serveWithCors("data-sources API Error", async (req) => {
  const caller = await resolveCaller(req, "portal");
  if (!caller) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  const url = new URL(req.url);
  // The path after /data-sources: [], ["test"], [id] or [id, action].
  const [first, action] = (url.pathname.split("/data-sources")[1] ?? "").split("/").filter(Boolean);

  if (!first) {
    if (req.method === "GET") {
      return await handleListDataSources(url, caller);
    }
    if (req.method === "POST") {
      return await handleCreateDataSource(req, caller);
    }
  } else if (first === "test" && req.method === "POST") {
    return await handleTestConnection(req, caller);
  } else {
    const response = await routeConnection(req, caller, first, action);
    if (response) {
      return response;
    }
  }

  return Response.json({ error: "Not found" }, { status: 404 });
});
