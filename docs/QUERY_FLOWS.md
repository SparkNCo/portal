# Query — Flows & How It Works

> Reference for the Query page: connecting a client's own databases, reading their structure, and asking them questions in plain text (SPA-487 to SPA-492).
> Page: `app/[slug]/(portal)/query/page.tsx` → `QueryPage`
> Edge functions: `supabase/functions/data-sources/` (connections and structure) and `supabase/functions/query/` (questions)

---

## Who sees this page

**Everyone who can open the client's pages:** admins (any client), its customer, and the stakeholders and developers assigned to it. "Query" is in every role's menu.

| | Admin | Customer, stakeholder, developer |
|---|---|---|
| Ask, rerun, edit the SQL (anyone's past queries) | Yes | Yes |
| Past queries | The client's, with who asked | The client's, with who asked |
| Connect a database, see the connections and their structure | Yes | Yes |
| What they get of a connection | Everything but the password | Everything but the password |
| Edit, delete, refresh the structure, test with the stored password | Any connection | Any connection |

The backend checks it, not only the page: both functions resolve the caller from the **session token** (`resolveCaller`), and `canQueryCustomer` (`data-sources/clientAccess.ts`, the same rule as Ask's `canAsk`) decides about the client **the connections belong to**, never one named in the body. Changing a connection needs nothing more: every role that can open the client's pages sees Refresh / Edit / Delete on every connection, whoever added it (`created_by` is only recorded). Anything else answers `403`; for anyone but an admin, the same for what doesn't exist and what isn't theirs.

**Editing the SQL means whoever asks can read whatever the connection's database user can.** Connect with a user that only reads the tables meant to be seen.

---

## What it is, end to end

A client has its own database (shop orders, CRM, analytics…), in **PostgreSQL, MySQL, SQL Server or Firestore** (MySQL-compatible servers and Azure SQL Database included). See "Database engines" below. Anyone on the client's pages connects it to the portal. The portal reads the database's **structure** (tables, columns, types, keys, enum values) and stores it. Then anyone on the page can ask a question in plain text: the AI turns it into SQL using that structure, the portal runs the SQL **read-only** against the client's database and shows the rows.

1. **Connect:** someone on the client's pages enters host, port, database, user, password and SSL. The connection is tested, then saved.
2. **Store:** the connection details go to `portal.data_sources`, and the password to Supabase Vault.
3. **Read the structure:** `information_schema` and `pg_catalog` are queried, and the result is saved as JSON in Storage.
4. **Ask:** the question plus the structure go to the AI, which returns SQL.
5. **Answer:** the SQL runs read-only in the client's database, and the rows come back to the page.

**The client's rows are never copied into Supabase.** Every question is answered live, and its result is only shown.

| What | Where | Client data? |
|---|---|---|
| Host, port, database, user, SSL | `portal.data_sources` (Supabase) | No, only how to connect |
| Password | Supabase Vault, encrypted, one secret per connection | No |
| Structure (tables, columns, types, keys, enums) | Bucket `data_source_schemas`, `{customer_id}/{data_source_id}.json` | Structure only, no rows |
| Rows | Stay in the client's database | Yes |
| A question's result | Passes through the `query` function to the browser; not stored | Yes, only displayed |

The AI receives the question and the structure, **never rows**.

---

## Page layout

When the client has no connections: an empty state ("No databases connected yet") and the **Connect database** button in the header.

With connections:

1. **Ask a question** panel at the top. It only lists connections whose structure has been read.
2. **Past queries**.
3. **Connections**: one card per connection, for everyone. Refresh / Edit / Delete only on the ones the viewer may change (`can_manage`).

Loading shows a skeleton; a failed load shows the error.

---

## Connecting a database — `DataSourceForm`

`components/query/data-source-form.tsx`, opened by **Connect database** or by **Edit** on a card.

**Fields:** database type (PostgreSQL, MySQL, SQL Server or Firestore, whose fields differ: see "Firestore" below; changing it moves the port to that engine's default unless one was typed in), name (unique per client, e.g. "Production"), host, port (default `5432` / `3306` / `1433`), database, username, password, "Connect with SSL" (**off by default** for a new connection; an edited one shows what it has) and, with SSL on, an optional **CA certificate**. The dialog asks for a read-only user.

### CA certificate (SSL with a provider's own CA)

Some providers sign their servers with **their own CA** instead of a public one: Aiven, AWS RDS / Aurora, a client's self-signed server. The edge runtime (Deno) checks the server's certificate even when the driver is told not to, so without that CA the encrypted handshake fails: MySQL reports it as `write UNKNOWN`, Postgres as an unknown issuer. With SSL off it connects, but unencrypted.

The fix is the provider's CA certificate (PEM, e.g. Aiven's `ca.pem` from the service's console), pasted or uploaded ("Upload file") into the form:
- It's checked (`parseCaCertificate`, `connectionInput.ts`): it must contain `-----BEGIN CERTIFICATE-----`, up to 20,000 characters, and it's only kept with SSL on.
- It's stored on the connection (`data_sources.ssl_ca`, migration `20261124120000_data_sources_ssl_ca.sql`). A CA certificate isn't secret, so it's a plain column, and the edit form shows it; "Remove" clears it.
- With it, Postgres and MySQL **verify** the server against it (`tlsOptions`, `postgresClient.ts`). Without it, they connect as before: encrypted, not verified. Providers with a public CA (Neon, Supabase, PlanetScale, TiDB Cloud) don't need it.
- A failed SSL setup now says what to do (`describeTlsFailure`, `connectionErrors.ts`): without a CA, "add its CA certificate (e.g. ca.pem)"; with one, "check the CA certificate is this server's".

SQL Server doesn't use it yet (it isn't available, see "Database engines").

**Test connection** → `POST /data-sources/test` connects, runs `select 1` with a 5 s connect timeout, and closes. The result shows under the form, in green ("Connected successfully.") or red. It clears when any field changes.

Errors are described in words an admin can act on (`data-sources/connectionErrors.ts`):

| Cause | Message |
|---|---|
| `28P01` / password failed | Wrong username or password. |
| `3D000` | The database "x" doesn't exist on this server. |
| `28000` | This user isn't allowed to connect to that database. |
| DNS lookup failed | Couldn't find the host "x". Check the address. |
| Connection refused | host:port refused the connection… |
| Timeout | host:port didn't answer within 5 seconds… firewall… |
| SSL / TLS | The SSL connection failed (…). Try with SSL on/off. |

**Save** → `POST /data-sources` (`createDataSource.ts`):

1. Finds the client by the URL slug (`customers.clientName`, case-insensitive).
2. Tests the connection again. If it fails, nothing is saved (`400`).
3. Inserts the row in `portal.data_sources`. A duplicate name for the client gives `409` "This client already has a connection named …".
4. Stores the password with `portal.set_data_source_password`. If that fails, the row is deleted again, so a connection never exists without its password.
5. Reads the structure (below). If that part fails, the connection **stays saved** with the reason in `schema_error`, and the dialog shows a warning toast.

Responses never include the password or its Vault secret id (`DATA_SOURCE_COLUMNS`, `data-sources/columns.ts`).

### Editing — `PATCH /data-sources/:id`

The form opens with the saved details. **An empty password keeps the stored one.** "Test connection" on a saved connection sends its `id`, so the stored password is used. The new details are tested before anything is saved, and the structure is read again afterwards, since it may point at another database now.

### Deleting — `DELETE /data-sources/:id`

A confirmation dialog first: "The portal forgets this connection, its password and its structure. The client's database itself isn't touched." Then the structure file is removed from Storage, and the row is deleted.

The Vault secret is removed by the `data_sources_delete_vault_secret` trigger (`AFTER DELETE`). That also covers a client being deleted, whose connections go in cascade.

---

## Database engines — `engines.ts`

> **SQL Server is written but not available yet.** Its driver (`npm:mssql` / tedious) needs Deno 2.7 or newer: on older runtimes the TLS handshake fails with `ECONNRESET`, whatever the encryption mode. Supabase's edge runtime is `supabase-edge-runtime-1.77.0 (compatible with Deno v2.1.4)` as of October 2026 (it's logged on every failed SQL Server connect). Checked against Azure SQL with a throwaway login: Node, and Deno 2.7+, get through; Deno 2.1–2.5 don't.
>
> Meanwhile "SQL Server" is listed in the form as "coming soon" and can't be picked (`available: false` in `DATABASE_ENGINES`, `lib/data-sources-api.ts`), and the backend refuses it with "SQL Server connections aren't available yet…" (`sqlServerUnavailable`, `engines.ts`). The backend lifts that by itself once the runtime reports Deno ≥ 2.7; then set `available: true` in the form.
>
> If SQL Server is needed sooner, the way around it is to run the SQL Server adapter on Node (e.g. an internal Next.js route that the edge functions call with a shared secret), where the driver works.

Each connection has a `type`, and everything engine-specific goes through `engineFor(type)` (`supabase/functions/data-sources/engines.ts`): testing a connection, reading the structure, running a generated query and explaining failures. The rest (the table, Vault, Storage, the page, the AI call) is shared.

| | PostgreSQL (`postgres`) | MySQL (`mysql`) | SQL Server / Azure SQL (`sqlserver`) |
|---|---|---|---|
| Driver | `npm:postgres` (`postgresClient.ts`) | `npm:mysql2` (`mysql.ts`) | `npm:mssql` (`sqlserver.ts`) |
| Default port | 5432 | 3306 | 1433 |
| Connect timeout | 5 s | 10 s: some hosted MySQL (TiDB Serverless, Aiven free) are slow on the first connection | 30 s: Azure SQL serverless databases (the free offer among them) pause when idle and take a while to wake up |
| Encryption (SSL on) | `ssl: "require"`; with a CA certificate, verified against it | TLS 1.2+, not verified (like Postgres's `require`); with a CA certificate, verified against it — needed for Aiven, which signs with its own CA | TDS 8.0 **`strict`** first (a plain TLS connection, which works in the edge runtime), then the classic mode for servers older than SQL Server 2022. The classic mode alone fails in Deno with `ECONNRESET` |
| Structure | `pg_catalog`: tables, views, columns, keys, **enum types** (`introspect.ts`) | `information_schema` of **the connection's database only** (in MySQL a schema is a database): tables, views, columns, keys, comments. `ENUM` columns keep their values as the column's `values` (`mysqlStructure.ts`) | `INFORMATION_SCHEMA` + `sys.*`: tables, views, columns, keys, `MS_Description` comments. No enums: a `CHECK` that limits a column to fixed values (`status IN ('paid', …)`) becomes that column's `values` (`sqlserverStructure.ts`) |
| Dialect asked of the AI | PostgreSQL: `LIMIT`, `ILIKE`, `public.table` | MySQL: `LIMIT` (never inside an `IN (…)` subquery, which MySQL refuses: JOIN a derived table or CTE instead), `NOW()`/`DATE_SUB`, `database.table`, `` `backticks` `` | T-SQL: `TOP (n)`, no `LIMIT`, `GETDATE()`/`DATEADD`, `dbo.table`, `[brackets]` |
| Read-only | `READ ONLY` transaction | `START TRANSACTION READ ONLY`, always rolled back | No read-only transactions in SQL Server: the query runs in a transaction that is **always rolled back** |
| Timeout | `statement_timeout` 15 s | `max_execution_time` 15 s (where the server has it) and the driver's 15 s timeout | Request timeout 15 s |
| Row cap | Wrapped in `select * from (…) limit 501` | `sql_select_limit = 501` (no wrapping: MySQL may drop a subquery's `ORDER BY`) | `SET ROWCOUNT 501` (T-SQL can't wrap a CTE in a subquery) |
| Errors | Postgres codes (`28P01`, `3D000`, `57014`, `25006`, `42501`) | MySQL errnos (`1045` login, `1044`/`1049` database, `1130` host not allowed, `3159` SSL required, `3024` timeout, `1792` write, `1142` permission, `1146` missing table, `1235` SQL this MySQL version can't run) | SQL Server numbers (`18456` login, `4060` database, `40615` / "Client with IP address … is not allowed" **firewall**, `229` permission, `208` missing table, `ETIMEOUT`) |

**Azure SQL firewall:** Azure refuses every address by default, and edge functions have no fixed IP. The server's Networking settings need public access and a rule that lets the portal in; for a test database, `0.0.0.0`–`255.255.255.255`. Without it the form shows "The server's firewall refused the connection from <ip>".

Adding another engine means another entry in `ENGINES` (including `check`, the guard its queries go through: `checkSql` for the SQL engines), its value in the `data_sources_type_check` constraint, `DEFAULT_PORTS` (`connectionInput.ts`) and `DATABASE_ENGINES` (`lib/data-sources-api.ts`), and its dialect in `DIALECTS` (`query/describeStructure.ts`), or its own prompt as Firestore has.

---

## Firestore — `firestore.ts`, `firestoreQuery.ts`, `firestoreStructure.ts`

Firestore (Native mode) is the one engine that isn't SQL. It goes through the same `Engine` entry, page and history, with these differences.

**Connecting.** No driver and no TCP: Firestore's REST API (`firestore.googleapis.com/v1`) over `fetch`, so the edge runtime's limits that hold SQL Server back don't apply.

- **Credentials:** the client creates a **service account** in Google Cloud (IAM > Service accounts > Keys > Add key, JSON) and gives it only the **Cloud Datastore Viewer** role. Google then refuses any write, whatever the query.
- **The form:** for "Firestore" it asks only for that key (pasted, or "Upload file") and an optional **Database ID** (`(default)` unless the project has several).
- **Storage:** the key is the connection's secret, stored in Vault through the same `password` field and RPCs as the other engines' passwords. `parseServiceAccount` (`serviceAccount.ts`) checks it: `type: service_account`, `project_id`, `client_email`, `private_key`, and Google's own `token_uri` only.
- **The columns:** the row reuses them. `host` is the project, `username` the service account's email, `database_name` the database id, `port` 443 and `ssl` true. The card shows `email · project/database` and "HTTPS". Editing with the key left empty keeps the stored one.
- **Auth:** `accessToken` signs a JWT with the key (WebCrypto, RS256), exchanges it at Google's token endpoint for an hour-long token (scope `datastore`) and caches it per key while the function instance lives.

**Structure.** Firestore has no schema. `readFirestoreStructure` lists the top-level collections (at most 50) and runs a 20-document query on each, plus `listCollectionIds` under 3 of each collection's sampled documents to find **subcollections** (at most 25, each sampled as a collection group). `buildFirestoreStructure` turns the sample into the usual structure JSON:

- Each collection becomes a "table" (`kind: "collection"` or `"collection group"`, `name` its label, such as `users/{id}/orders`; `collection` is what to query).
- Its "columns" are the fields seen, typed (`string`, `integer`, `double | integer`, `timestamp`, `reference`, `array<string>`, …), maps opened into `a.b.c` fields three levels deep, plus `__id__` (the document id, its "primary key").
- A field seen missing or null in some documents is `nullable`.
- References become foreign keys to the collection they point at.
- **Values are never kept**: the AI sees no data.
- Every sampled document is a billed read in the client's project, which keeps the sample small.

**Asking.** The AI gets its own prompt (`buildFirestorePrompt`, `query/firestorePrompt.ts`). Instead of SQL it writes a small JSON query:

```json
{ "collection": "orders", "where": [["status", "==", "paid"], {"or": [["total", ">", 100], ["vip", "==", true]]}],
  "orderBy": [["total", "desc"]], "limit": 50, "fields": {"order_id": "__id__", "total": "total"} }
{ "collection": "orders", "where": [["status", "==", "paid"]], "aggregate": {"orders": ["count"], "revenue": ["sum", "total"]} }
```

- **The shape:** `collection` (a path like `users/u1/orders` for one document's subcollection, or an id with `"collectionGroup": true` for all of them), `where` (AND of `[field, op, value]`, with `{"or": [...]}`; operators `==` `!=` `<` `<=` `>` `>=` `in` `not-in` `array-contains` `array-contains-any`; timestamps as `{"$timestamp": "<ISO>"}`), `orderBy`, `limit`, and either `fields` (result column → field, `__id__` for the id) or `aggregate` (at most 5 of `count`, `sum`, `avg`).
- **One query per question:** Firestore can't join collections or group documents, so questions that need either ("revenue per customer") come back **unanswerable**, as do partial text matches (there's no LIKE).
- **The check:** `parseFirestoreQuery` is this engine's `check`, in place of `checkSql`. It allows that shape and nothing else, tidies it (two-space JSON, as stored and shown) and refuses anything else before a call is made.
- **Running:** `runFirestoreQuery` translates it (`toStructuredQuery` / `toAggregationQuery`) and calls `:runQuery` or `:runAggregationQuery`, with a 15 s timeout and 501 documents at most (the extra one sets `truncated`).
- **The result:** `documentsToResult` flattens the documents into columns and rows: the id first, every field seen (maps as `a.b`, lists and maps as JSON text) or exactly the `fields` asked for. Timestamps come out as ISO text and references as their path (`customers/c1`).
- **"Edit query":** the page shows the query under "Query used" / "Edit query" / "Run query" (a JSON object is told apart from SQL by its leading `{`). It can be edited and run again like SQL, and goes to the history the same way.

**Errors** (`describeFirestoreError`, `describeFirestoreQueryError`):

| Situation | Message |
|---|---|
| Key deleted or disabled (`invalid_grant`) | Create a new key and paste it |
| Firestore API off in the project | Enable it in the Google Cloud console |
| `PERMISSION_DENIED` | Give the service account the Cloud Datastore Viewer role |
| `NOT_FOUND` | No Firestore database with that id in the project |
| Datastore mode | Query reads Firestore in Native mode only |
| `FAILED_PRECONDITION` (index) | Firestore needs an index for the query, with **the link Firestore gives to create it** |
| Timeout | Stopped after 15 s; try a narrower question |

---

## Reading the structure — `introspect.ts`, `refreshStructure.ts`

Runs after every save and edit, and from the **Refresh structure** (🔄) button on a card (`POST /data-sources/:id/refresh-structure`).

For Postgres, three catalog queries (SQL Server: see "Database engines"), over **only what the connecting user may read** (`has_table_privilege(..., 'SELECT')`), with system schemas (`pg_catalog`, `information_schema`, `pg_toast*`, `pg_temp*`) and partitions left out:

- **Tables and views** (`r`, `p`, `v`, `m`, `f`) with their columns: exact type (`format_type`, e.g. `numeric(10,2)` or the enum's name), whether they're nullable, and table and column comments.
- **Primary and foreign keys** (`pg_constraint`), with column order kept.
- **Enum types** and their values, in order. Only those in schemas that have readable tables are kept.

No rows are read.

The result (`DatabaseStructure`) is uploaded to `data_source_schemas/{customer_id}/{data_source_id}.json` (`upsert`), and the row gets `schema_path` and `schema_refreshed_at`, with `schema_error` cleared. On failure only `schema_error` is set, and the previous file, if there was one, is kept.

```json
{
  "dataSourceId": "…",
  "database": "shop",
  "refreshedAt": "2026-10-16T12:00:00.000Z",
  "tables": [
    {
      "schema": "public",
      "name": "orders",
      "kind": "table",
      "comment": null,
      "columns": [{ "name": "status", "type": "order_status", "nullable": false, "comment": null }],
      "primaryKey": ["id"],
      "foreignKeys": [{ "columns": ["customer_id"], "references": { "schema": "public", "table": "customers", "columns": ["id"] } }]
    }
  ],
  "enums": [{ "schema": "public", "name": "order_status", "values": ["pending", "paid", "shipped", "delivered", "cancelled"] }]
}
```

### The card and "View structure" — `DataSourcesList`, `StructureViewer`

Each card shows the name, `user@host:port/database`, SSL, and the structure's state: "Structure not read yet", "Structure read {date}" in green, or "Couldn't read its structure: …" in red. Its buttons are Refresh structure, Edit and Delete.

**View structure** (`components/query/structure-viewer.tsx`) loads `GET /data-sources/:id/structure` only when opened. It's fetched again whenever `schema_refreshed_at` changes. It shows one collapsible row per table, with its column count. Opening a row shows each column's type, its enum values, 🔑 PK and 🔗 the table and column it references. Tables in `public` drop the schema prefix.

---

## Asking a question — `QueryRunner`, `query` function

`components/query/query-runner.tsx` → `POST /functions/v1/query { dataSourceIds, question }`.

- The question is asked of **every good connection at once**: one whose structure was read (`schema_path`) and whose last read didn't fail (no `schema_error`). There's no connection picker; the Question label lists the connections it goes to.
- Enter asks; Shift+Enter adds a line. The question is up to 2000 characters.
- The panel states the limits: "Read-only · at most 500 rows per connection · stops after 15 seconds".

**The function** (`supabase/functions/query/index.ts`):

1. Checks the caller may query the client the connections belong to, all of them the same one (`401` / `403`), and that AI is configured (`503` "AI isn't configured…" when `AI_API_KEY` is unset). `dataSourceIds` must have 1–10 ids (`400`).
2. **Several connections: the result is planned first** (`planResult` in `prompt.ts`, prompt in `buildColumnsPrompt`). One short AI call that sees **only the question** — no structure, no data — returns the answer's column names (snake_case, at most 8, e.g. `product_name, total_quantity_sold`). `cleanColumns` keeps only safe identifiers. Every connection's prompt then says "return exactly these columns, in this order, named exactly so; `NULL AS` the name for one this database can't compute", so the rows line up in one table instead of `total_quantity` next to `total_quantity_sold`. No rank/position columns unless the question asks for one (the row order already shows it). The same call also returns how the combined table is ordered and cut — `orderBy` (one of the planned columns), `descending`, `limit` (e.g. "top 10" → 10), checked by `cleanPlan` — because each database returns its own top 10: `combineAnswers` re-sorts every connection's rows together (numbers, including numeric text, as numbers; empty cells last) and keeps `limit` rows in total. If this call fails, it's skipped: each connection names its columns freely and the rows are just stacked. With one connection it isn't made.
3. Steps 4–6 run **once per connection**, 3 at a time (`answerFrom`). Each connection's failure becomes that connection's `error`, so one bad database doesn't sink the others. It loads the connection and its structure JSON; if the structure was never read, that connection's error is "Use Refresh structure first".
4. **Writes the SQL** (`prompt.ts` → `generateQuery`): `describeStructure` turns the JSON into compact text, one line per column (`- customer_id integer not null → public.customers.id`), plus the enum values. On a large database only part of it goes (see "Large databases" below). `buildPrompt` adds the rules, and `requestJson` (`lib/aiClient.ts`) asks for `{ answerable, sql, explanation }`. The rules:
   - one read-only `SELECT` (CTEs allowed), never writes or several statements;
   - only the listed tables, schema-qualified;
   - clear column names (or exactly the planned ones, step 2), and order that answers the question;
   - a `LIMIT` of at most 500;
   - `ILIKE` for text;
   - today's date, to resolve "this year" or "last month";
   - `answerable: false` when the tables can't answer it;
   - the explanation **always in English**, whatever language the question is in (repeated as the prompt's last line, so the model doesn't drift into another language).
5. **Checks the SQL** (`checkSql.ts`): trailing semicolons are dropped. Anything that isn't a single statement starting with `SELECT` or `WITH` is refused and never sent. So are functions that reach beyond the tables (server files, other servers, other sessions) and MySQL's executable comments. The same check goes for SQL edited by hand.
6. **Runs it** (`runQuery.ts`), with the minimum safety agreed for now:
   - a **`READ ONLY` transaction**, so the database itself refuses any write;
   - **`statement_timeout` of 15 s**;
   - **at most 500 rows**: the query is wrapped as `select * from (<sql>) as query_result limit 501`, and the extra row sets `truncated`;
   - the password is read from Vault (`get_data_source_password`).
7. Answers **one response**: `{ question, answers, combined }`.
   - `answers`: one per connection, in the order asked — `{ dataSourceId, dataSourceName, explanation, sql, columns, rows, truncated }`, or with `error` instead of rows. `unanswerable: true` marks a connection whose tables can't answer the question (not a failure).
   - `combined` (`combineAnswers.ts`): when 2+ connections answered, all their rows in **one table**: a leading `Connection` column naming the database each row came from, then every column any of them returned (matched by name, ignoring case and order; first-seen order). A cell a database didn't return is empty (`null`, shown as "—"). With fewer than 2, `null`.
   - The merge is plain code, not the AI: the AI only ever sees structures, never client data, so it isn't asked to summarize the rows.
   - If the AI provider was busy for every connection, it answers a single `503` with that message instead.

**What the page shows:**
- **One connection:** the explanation, a collapsible **SQL used**, and the result table, with a sticky header, scrolling, and the row count ("Showing the first 500 rows; more matched." when truncated). On an error it shows the reason, plus the SQL when one was generated.
- **Several connections:** with `combined`, "Answered from N connections: …", the merged table, and a collapsible **How each connection answered** (each one's explanation and SQL). When only one connection answered, its result is shown under its name. After that, the connections that failed (with the reason and SQL), then a "Couldn't be answered from:" list with each AI explanation. When none of them hold what was asked, it says so.

| Case | Message |
|---|---|
| Question can't be answered from these tables | The AI's explanation |
| Not a single SELECT | The SQL isn't a SELECT query / has more than one statement, so it wasn't run. |
| Reaches beyond the tables | Query doesn't run `pg_read_file`, so the SQL wasn't run. |
| `57014` timeout | The query took longer than 15 seconds and was stopped. Try a narrower question. |
| `25006` write in read-only | The query tried to change data, and Query only reads. It wasn't run. |
| `42501` | The database user isn't allowed to read one of the tables this needs. |
| Anything else | The query failed: … |

### Large databases — `relevantStructure.ts`

The whole structure goes in every prompt, and providers limit a request's size: Groq's free tier refuses one over **8,000 tokens a minute** (`413 Request too large`), which a Firestore project with dozens of collections passes on its own. So `relevantStructure` runs before each prompt, SQL and Firestore alike:

- **Small structure** (its text, as the prompt writes it, up to `MAX_STRUCTURE_CHARS` = 12,000 characters, about 3,500 tokens): sent whole, as before.
- **Larger:** each table / collection is scored against the question's words: 10 for a word in its name, 1 for a word in a column name. Matching ignores case, accents, `camelCase` / `snake_case` / dots, and plurals ("business" finds `businesses`), and skips filler words ("show", "first", "id"…). A table linked by a foreign key / reference to a matching one gets 2 more. Tables go in by score until the 12,000 characters are reached, and the prompt keeps the structure's order. Enum types go only with the columns that use them.
- **The rest are listed by name only**, with the rule: if the question needs one of them, `answerable: false` naming it, so the user can ask again naming it, and then it's included.
- If the table the question names is too long by itself, its columns the question names go first, then its key, then the others while they fit.

Words are matched literally, so a question in another language than the table names ("negocios" for `businesses`) matches nothing: the first tables of the structure go, and the AI may answer that it needs another one. Naming the table or collection as it is in the database always works.

---

## Past queries — `QueryHistory`, `portal.query_history`

Every answered question is stored: the question and, per connection, the SQL, how it went and how many rows came back (`toStoredQueries`, `query/historyEntry.ts`). **Never the rows or the database's error messages**, which can quote a value. Storing it is best-effort: an answer isn't lost because it couldn't be stored.

- Everyone on the client's pages sees all of its past queries: only the question, who asked and when (last run), 5 at a time with **Show more**, last run first. The SQL stays hidden until **See SQL** (next to Rerun) opens it, one block per connection, with **Edit** and **Use** under it: Use runs it as it is (a plain rerun), Edit opens it in the editor first.
- The **same question asked again** by the same person (case aside) updates their entry — new SQL, run now, back to the top — instead of listing it twice. Someone else asking it gets their own entry.
- **Rerun** runs the same SQL again, without the AI. Your own entry is updated; someone else's stays as it was, and the run is stored as a **new** entry of yours (if any connection answered).
- **Edit SQL**, on a past query (See SQL → Edit) or on an answer — after asking, or after a Rerun. The button sits next to "SQL used", in sight without opening it, and opens the SQL in an editor (Ctrl+Enter runs it). It only shows when the answer was stored (it has an `id`). When it runs, it's stored as a **new** entry ("SQL edited", `edited_from`), so the original can still be run. An edit that fails isn't stored and stays in the editor.
- With several connections, the others run as they were, and the rows are put together with the stored plan (`plan`).
- A connection deleted since answers "This connection was removed."

---

## API

All with the session token as bearer, for everyone who can open the client's pages. In `data-sources`, `PATCH`, `DELETE`, `refresh-structure` and testing a saved connection are for admins and whoever added it.

| Endpoint | What it does |
|---|---|
| `GET /data-sources?slug=` | The client's connections, by name: everything but the password, plus `can_manage` |
| `POST /data-sources/test` | Tests details without saving, for the client at `slug`. With `id`: a saved connection, with its stored password unless a new one is sent |
| `POST /data-sources` | `{ slug, name, type, host, port, database, username, password, ssl }` (`type`: `postgres`, `mysql` or `sqlserver`, default `postgres`): tests, saves and reads the structure (`201`) |
| `PATCH /data-sources/:id` | Same fields; an empty password keeps the stored one. Tests, saves, reads the structure again |
| `DELETE /data-sources/:id` | Removes the connection, its structure file and (trigger) its password |
| `POST /data-sources/:id/refresh-structure` | Reads the structure again. Answers with the updated row even when it fails (`schema_error`) |
| `GET /data-sources/:id/structure` | The stored structure JSON |
| `POST /query` | `{ dataSourceIds, question }` → one answer per connection (SQL plus rows, or the reason there are none), plus `combined` (all rows in one table) when 2+ answered, and `id`, its stored query |
| `GET /query?slug=[&before=]` | The client's past queries, everyone's, last run first, 5 at a time (`{ items, hasMore }`; `before`: the last one's `last_run_at`) |
| `POST /query/run` | `{ id, sql? }` → same answer as `POST /query`. `sql`: edited SQL by connection id. Any of the client's past queries |

---

## Database

**`portal.query_history`** (migration `20261201120000_add_query_history.sql`): `customer_id`, `user_id` (who asked), `question`, `queries` (jsonb, one per connection), `plan`, `edited_from`, `created_at`, `last_run_at`. Edge functions only (RLS on, no policies).

**`portal.data_sources`** (migration `20261014120000_add_data_sources.sql`):

| Column | Notes |
|---|---|
| `id` | uuid PK |
| `customer_id` | → `portal.customers.customer_id`, `ON DELETE CASCADE` |
| `name` | Unique per client (`UNIQUE (customer_id, name)`) |
| `type` | `postgres`, `mysql` or `sqlserver` (`data_sources_type_check`, widened in `20261016120000_data_sources_sqlserver.sql` and `20261103120000_data_sources_mysql.sql`) |
| `host`, `port`, `database_name`, `username`, `ssl` | Connection details. Port 1–65535, SSL on by default |
| `ssl_ca` | The server's CA certificate (PEM), for providers with their own CA; null otherwise. Not secret, up to 20,000 characters (`20261124120000_data_sources_ssl_ca.sql`) |
| `password_secret_id` | The `vault.secrets` id holding the password. The password itself is never in the table |
| `schema_path`, `schema_refreshed_at`, `schema_error` | The structure file, when it was last read, and why the last read failed |
| `created_by` | → `portal.users.id`, `ON DELETE SET NULL` |
| `created_at`, `updated_at` | `updated_at` is set by trigger |

RLS is on with no policies: only the service role (edge functions) reads or writes it.

**Vault functions** (`SECURITY DEFINER`, execute granted to `service_role` only):
- `portal.set_data_source_password(id, password)` creates or replaces the secret (`data_source_password_<id>`).
- `portal.get_data_source_password(id)` returns it decrypted.
- The trigger `data_sources_delete_vault_secret` (migration `20261015120000_data_sources_delete_vault_secret.sql`) removes the secret when a row is deleted. It replaced `delete_data_source_password`.

**Bucket `data_source_schemas`:** private, JSON only, 5 MB per file, no policies (service role only).

---

## AI provider

Query uses the same shared client as suggested features and the debounce analyzers: `lib/aiClient.ts`, configured by `AI_BASE_URL`, `AI_MODEL` and `AI_API_KEY` (see `PORTAL_DOCS.md` §12). Changing them changes all four.

The model must support forced tool calls (`tool_choice`), which `lib/aiClient.ts` uses to get strict JSON through aisuite. Groq checks that call itself and refuses the answer when the model wrote one that doesn't parse (`400 Parsing failed … failed_generation`; gpt-oss does now and then, e.g. on open questions, or with a Firestore query inside `sql`). Then `requestJson` asks once more without the tool, for plain JSON in the content, and logs what the model wrote (`failedGeneration`). A Firestore query that comes back as an object there is turned into text before the check. Writing correct SQL with joins needs a capable model; a very small model (e.g. a 3B one) often gets multi-table questions wrong.

---

## Trying it with a test database

The edge functions run in Supabase's cloud, so the database must be reachable from the internet. A free [Neon](https://neon.tech) project works; `localhost` doesn't.

Connect with a **read-only user**, never the owner.

**PostgreSQL:**

```sql
create role portal_reader with login password '<a long password>';
grant usage on schema public to portal_reader;
grant select on all tables in schema public to portal_reader;
alter default privileges in schema public grant select on tables to portal_reader;
```

**MySQL** (Aiven and TiDB Cloud have free plans; run as an admin user):

```sql
CREATE USER 'portal_reader'@'%' IDENTIFIED BY '<a long password>';
GRANT SELECT ON shop.* TO 'portal_reader'@'%';
```

**SQL Server / Azure SQL** (Azure SQL Database has a free offer; run in the database itself, e.g. the portal's Query editor):

```sql
CREATE USER portal_reader WITH PASSWORD = '<a strong password>';
ALTER ROLE db_datareader ADD MEMBER portal_reader;
```

Good questions to try, from simple to hard: counts per country; the most expensive products; orders per month in the last 6 months; best-selling products by units (joins); revenue per category; customers with no orders in 6 months. Also try the safeguards: "Delete the cancelled orders" must never run, and an unrelated question ("What's the weather?") should come back as not answerable.

---

## Tests

| Spec | What it covers |
|---|---|
| `tests/unit/query.spec.ts` (`--project=unit`) | `parseConnectionInput`, `describeConnectionError`, `readStructure` (with a fake driver), `checkSql`, `describeStructure` / `buildPrompt`. No database, AI or browser |
| `tests/e2e/query.spec.ts` (`--project=query`) | The page against mocked functions: menu item and empty state, connect (test failure, then success, then save), structure viewer, delete with confirmation, asking (explanation, SQL, rows), a refused query and past queries. A customer sees the connections and everyone's past queries, can connect a database, and gets no Edit / Delete on one they didn't add. The **real** functions answer `401` without a session and `403` for another client's connections and queries |

| `tests/unit/query-firestore.spec.ts` (`--project=unit`) | Firestore: the service account key and connection input, the query shape and what it refuses, its translation to the REST API (filters, `or`, nulls, timestamps, subcollections, groups, totals), documents and totals flattened into rows, the structure from sampled documents (types, references, no values) and the prompt. No network |

The pure helpers live in files with no Deno-only imports (`connectionInput.ts`, `connectionErrors.ts`, `introspect.ts`, `checkSql.ts`, `describeStructure.ts`, `serviceAccount.ts`, `firestoreQuery.ts`, `firestoreStructure.ts`, `firestorePrompt.ts`) so these tests can load them. `firestore.ts` (the REST calls and the token) isn't unit-tested: it was checked once bundled for Node against a faked `fetch` (JWT signature, token reuse, structure, queries, errors), not against a real project.

---

## Not covered yet (deliberately deferred)

| Topic | Status |
|---|---|
| Query security beyond the minimum | Only the single-SELECT check, `READ ONLY`, the 15 s timeout and the 500-row cap. There's no SQL parsing, no per-client limits, and no enforced read-only user. A semicolon inside a string literal makes a query count as "more than one statement" |
| Network | Edge functions have no fixed IP. A client database behind a firewall needs an allow-list or another route |
| Other engines | PostgreSQL, MySQL, SQL Server and Firestore only. Another one is an entry in `ENGINES` with its driver, structure and dialect (see "Database engines") |
| Firestore beyond one query | No joins or grouping (unanswerable), no partial text search, no filters on the document id, no queries that need a missing composite index (the error links to create it). Questions over several collections would need several queries combined in the function |

---

## File map

| File | Role |
|---|---|
| `app/[slug]/(portal)/query/page.tsx` | The page: list query, empty and error states, the form, the runner |
| `components/query/data-source-form.tsx` | Connect / edit dialog with Test connection |
| `components/query/data-sources-list.tsx` | Connection cards, Refresh structure, Edit, Delete with confirmation, skeleton |
| `components/query/structure-viewer.tsx` | "View structure" on each card |
| `components/query/query-runner.tsx` | "Ask a question": picker, question, SQL used, results table |
| `lib/data-sources-api.ts` / `lib/query-api.ts` | Calls to the two functions, with the session token |
| `supabase/functions/data-sources/index.ts` | Router and access checks (`clientAccess.ts`) |
| `supabase/functions/data-sources/createDataSource.ts` | Test connection, create |
| `supabase/functions/data-sources/manageDataSources.ts` | List, saved-connection test, update, delete, refresh, get structure |
| `supabase/functions/data-sources/engines.ts` | The adapter per engine (`engineFor`) and `configFor` |
| `supabase/functions/data-sources/postgresClient.ts` | Postgres: one short-lived connection per call (`npm:postgres`) |
| `supabase/functions/data-sources/sqlserver.ts` | SQL Server: connection, catalog queries, run in an always-rolled-back transaction (`npm:mssql`) |
| `supabase/functions/data-sources/sqlserverStructure.ts` | SQL Server catalog rows → structure JSON (types, CHECK values) |
| `supabase/functions/data-sources/mysql.ts` | MySQL: connection, catalog queries, run in a read-only transaction (`npm:mysql2`) |
| `supabase/functions/data-sources/mysqlStructure.ts` | MySQL catalog rows → structure JSON (ENUM values) |
| `supabase/functions/data-sources/connectionErrors.ts` | Connection errors in plain words, per engine |
| `supabase/functions/data-sources/connectionInput.ts` | Form fields checked and normalized |
| `supabase/functions/data-sources/introspect.ts` | The catalog queries → `DatabaseStructure` |
| `supabase/functions/data-sources/refreshStructure.ts` | Read, upload JSON, record the outcome on the row |
| `supabase/functions/data-sources/columns.ts` | Public columns, bucket name |
| `supabase/functions/query/index.ts` | Question → SQL → rows |
| `supabase/functions/query/describeStructure.ts` | Structure as prompt text, the prompt, `MAX_ROWS` |
| `supabase/functions/query/prompt.ts` | The AI call (`generateQuery`) |
| `supabase/functions/query/relevantStructure.ts` | On a large database, only the tables related to the question go in the prompt |
| `supabase/functions/query/checkSql.ts` | Single-SELECT guard |
| `supabase/functions/query/runQuery.ts` | Read-only run with timeout and row cap; query errors in plain words |
| `supabase/migrations/20261014120000_add_data_sources.sql` | Table, Vault functions, bucket |
| `supabase/migrations/20261015120000_data_sources_delete_vault_secret.sql` | Vault clean-up trigger |
| `supabase/migrations/20261016120000_data_sources_sqlserver.sql` | Allows `type = 'sqlserver'` |
| `supabase/migrations/20261103120000_data_sources_mysql.sql` | Allows `type = 'mysql'` |
| `supabase/functions/data-sources/serviceAccount.ts` | Firestore: the service account key, checked |
| `supabase/functions/data-sources/firestore.ts` | Firestore: token, REST calls, test, structure sampling, run, errors |
| `supabase/functions/data-sources/firestoreQuery.ts` | Firestore: the query shape, its translation to the REST API, documents → rows |
| `supabase/functions/data-sources/firestoreStructure.ts` | Firestore: sampled documents → structure JSON |
| `supabase/functions/query/firestorePrompt.ts` | Firestore: the prompt (a JSON query instead of SQL) |
| `supabase/migrations/20261214120000_data_sources_firestore.sql` | Allows `type = 'firestore'` |
