-- Query can connect to Firestore as well as Postgres, SQL Server and MySQL.
-- A Firestore connection keeps its service account key (JSON) in Vault,
-- where the others keep their password; `host` holds the Google Cloud
-- project, `username` the service account's email, `database_name` the
-- Firestore database id ("(default)" unless the project has several), and
-- `port` 443 (it's reached over HTTPS). Its adapter is in
-- supabase/functions/data-sources/firestore.ts.

ALTER TABLE portal.data_sources DROP CONSTRAINT IF EXISTS data_sources_type_check;
ALTER TABLE portal.data_sources
  ADD CONSTRAINT data_sources_type_check CHECK (type IN ('postgres', 'sqlserver', 'mysql', 'firestore'));
