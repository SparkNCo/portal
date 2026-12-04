// @ts-nocheck
import { supabase } from "../client.ts";
import { parseConnectionInput } from "./connectionInput.ts";
import { engineFor } from "./engines.ts";
import { testSavedConnection } from "./manageDataSources.ts";
import { DATA_SOURCE_COLUMNS } from "./columns.ts";
import { refreshStructure } from "./refreshStructure.ts";
import { accessibleCustomerId, noAccess } from "./clientAccess.ts";

// POST /data-sources/test — does this database answer with these details?
// With `id`, tests a saved connection instead (see testSavedConnection);
// otherwise `slug` names the client it's for, which the caller must be able
// to open.
export async function handleTestConnection(req: Request, caller): Promise<Response> {
  const body = await req.json();
  if (typeof body?.id === "string" && body.id) {
    return await testSavedConnection(body.id, body, caller);
  }
  const slug = typeof body?.slug === "string" ? body.slug.trim() : "";
  if (!(await accessibleCustomerId(caller, slug))) {
    return noAccess();
  }

  const parsed = parseConnectionInput(body);
  if ("error" in parsed) return Response.json({ error: parsed.error }, { status: 400 });

  const error = await engineFor(parsed.config.type).test(parsed.config);
  return Response.json(error ? { ok: false, error } : { ok: true });
}

// POST /data-sources — saves a new connection for the client at `slug`, for
// anyone who can open its pages, after checking it works. The password goes
// to Vault, not the table. Then reads its structure; if that fails the
// connection stays saved, with the error on it (schema_error) to retry from
// the list.
export async function handleCreateDataSource(req: Request, caller): Promise<Response> {
  const body = await req.json();

  const slug = typeof body?.slug === "string" ? body.slug.trim() : "";
  if (!slug) {
    return Response.json({ error: "Missing client" }, { status: 400 });
  }
  const customerId = await accessibleCustomerId(caller, slug);
  if (!customerId) {
    return noAccess();
  }

  const name = typeof body?.name === "string" ? body.name.trim() : "";
  if (!name) return Response.json({ error: "Name is required" }, { status: 400 });
  const parsed = parseConnectionInput(body);
  if ("error" in parsed) return Response.json({ error: parsed.error }, { status: 400 });
  const { config } = parsed;

  const connectionError = await engineFor(config.type).test(config);
  if (connectionError) return Response.json({ error: connectionError }, { status: 400 });

  const { data: row, error: insertError } = await supabase
    .schema("portal")
    .from("data_sources")
    .insert({
      customer_id: customerId,
      name,
      type: config.type,
      host: config.host,
      port: config.port,
      database_name: config.database,
      username: config.username,
      ssl: config.ssl,
      ssl_ca: config.ca ?? null,
      created_by: caller.id,
    })
    .select(DATA_SOURCE_COLUMNS)
    .single();

  if (insertError) {
    if (insertError.code === "23505") {
      return Response.json({ error: `This client already has a connection named "${name}"` }, { status: 409 });
    }
    throw new Error(insertError.message);
  }

  const { error: passwordError } = await supabase
    .schema("portal")
    .rpc("set_data_source_password", { p_data_source_id: row.id, p_password: config.password });

  if (passwordError) {
    // No usable connection without its password: undo the row.
    console.error("[data-sources] storing the password failed", passwordError.message);
    await supabase.schema("portal").from("data_sources").delete().eq("id", row.id);
    throw new Error("Couldn't store the password securely. Nothing was saved.");
  }

  return Response.json(await refreshStructure(row, config), { status: 201 });
}
