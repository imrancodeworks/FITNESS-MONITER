-- =============================================================================
-- Least-privilege PostgreSQL roles for Gym CRM (tamper-proof audit trail)
--
-- Two roles:
--   owner role   owns the schema and every table; used ONLY by `prisma migrate deploy`
--                (DIRECT_URL in the release step). Never in the app's runtime env.
--   app role     what the running app and jobs connect as (DATABASE_URL). Reads and
--                writes business data, may only SELECT/INSERT the audit tables, owns
--                nothing, and is not a superuser, so it can neither disable the
--                append-only triggers nor set session_replication_role to skip them.
--
-- Run as a PostgreSQL superuser, after `prisma migrate deploy`, on the target database:
--
--   sudo -u postgres psql -d fitness_db -v ON_ERROR_STOP=1 \
--        -v owner_role=gymcrm -v app_role=gymcrm_app \
--        -f deploy/db-least-privilege.sql
--
-- Idempotent: safe to re-run after every release. It never sets passwords; set the
-- app role's password interactively afterwards (keeps it out of files and history):
--
--   sudo -u postgres psql -c '\password gymcrm_app'
--
-- Then check the result with `npm run ops:verify-db` using the app's DATABASE_URL.
-- Full procedure: deploy/DATABASE_ROLES.md
-- =============================================================================

\set ON_ERROR_STOP on

\if :{?owner_role}
\else
  \echo 'ERROR: pass -v owner_role=<role that owns the tables and runs migrations>'
  \quit
\endif
\if :{?app_role}
\else
  \echo 'ERROR: pass -v app_role=<role the app connects as>'
  \quit
\endif

SELECT current_database() AS db_name \gset
SELECT (:'owner_role' = :'app_role') AS same_role \gset
\if :same_role
  \echo 'ERROR: owner_role and app_role must be different roles.'
  \quit
\endif

SELECT rolsuper AS am_super FROM pg_roles WHERE rolname = current_user \gset
\if :am_super
\else
  \echo 'ERROR: run this script as a PostgreSQL superuser (e.g. sudo -u postgres psql ...).'
  \quit
\endif

SELECT NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = :'owner_role') AS owner_missing \gset
\if :owner_missing
  \echo 'ERROR: owner role' :'owner_role' 'does not exist. It must be the role that ran the migrations.'
  \quit
\endif

BEGIN;

-- 1. The app role: login only, no special attributes. Created without a password.
SELECT format('CREATE ROLE %I LOGIN', :'app_role')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = :'app_role') \gexec
ALTER ROLE :"app_role" WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS INHERIT;

-- It must not inherit the owner's rights through membership (either direction is checked by
-- ops:verify-db; revoking a membership that does not exist is only a notice).
REVOKE :"owner_role" FROM :"app_role";

-- 2. Nothing for PUBLIC beyond connecting: no creating objects in the schema (PostgreSQL < 15
--    grants CREATE on "public" to everyone by default).
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC;

-- 3. Business data: read and write rows, use sequences. No DDL, no TRUNCATE, no triggers.
GRANT CONNECT ON DATABASE :"db_name" TO :"app_role";
GRANT USAGE ON SCHEMA public TO :"app_role";
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM :"app_role";
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO :"app_role";
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO :"app_role";

-- 4. Audit trail: append and read only. The triggers already refuse UPDATE/DELETE/TRUNCATE;
--    withholding the privileges as well means a missing or dropped trigger is not enough.
REVOKE UPDATE, DELETE, TRUNCATE, TRIGGER, REFERENCES ON "AuditLog", "PlatformAuditLog" FROM :"app_role";
GRANT SELECT, INSERT ON "AuditLog", "PlatformAuditLog" TO :"app_role";

-- 5. Prisma's migration ledger: readable (deep health check), never writable by the app.
REVOKE ALL ON "_prisma_migrations" FROM :"app_role";
GRANT SELECT ON "_prisma_migrations" TO :"app_role";

-- 6. Tables and sequences created by future migrations (run as the owner role) get the same
--    business-data grants automatically. A future append-only table must be added to step 4.
ALTER DEFAULT PRIVILEGES FOR ROLE :"owner_role" IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO :"app_role";
ALTER DEFAULT PRIVILEGES FOR ROLE :"owner_role" IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO :"app_role";

-- 6b. Company schemas (TENANT_SCHEMAS=1): the same rights as public, schema by schema.
--     Re-run this script after `npm run company:prepare`.
SELECT format(statement, nspname, :'app_role')
FROM pg_namespace,
  unnest(ARRAY[
    'GRANT USAGE ON SCHEMA %1$I TO %2$I',
    'REVOKE ALL ON ALL TABLES IN SCHEMA %1$I FROM %2$I',
    'GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA %1$I TO %2$I',
    'GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA %1$I TO %2$I',
    'REVOKE UPDATE, DELETE, TRUNCATE ON %1$I."AuditLog", %1$I."PlatformAuditLog" FROM %2$I',
    'REVOKE INSERT, UPDATE, DELETE ON %1$I."_prisma_migrations" FROM %2$I'
  ]) WITH ORDINALITY AS s(statement, position)
WHERE nspname ~ '^co_[a-f0-9]{16}$'
ORDER BY nspname, position \gexec

COMMIT;

-- 7. Report. These are warnings, not errors, so a local/dev database owned by "postgres"
--    can still be set up; production must show none of them.
SELECT rolsuper AS owner_is_super FROM pg_roles WHERE rolname = :'owner_role' \gset
\if :owner_is_super
  \echo 'WARNING: the owner role is a superuser. Use a dedicated non-superuser owner in production (see DATABASE_ROLES.md).'
\endif
SELECT EXISTS (SELECT 1 FROM pg_class c JOIN pg_roles r ON r.oid = c.relowner WHERE r.rolname = :'app_role' AND c.relnamespace = 'public'::regnamespace) AS app_owns_objects \gset
\if :app_owns_objects
  \echo 'WARNING: the app role owns objects in schema public. Reassign them: REASSIGN OWNED BY' :"app_role" 'TO' :"owner_role" ';'
\endif
SELECT EXISTS (SELECT 1 FROM pg_class c JOIN pg_roles r ON r.oid = c.relowner WHERE c.oid IN ('"AuditLog"'::regclass, '"PlatformAuditLog"'::regclass) AND r.rolname <> :'owner_role') AS audit_owner_mismatch \gset
\if :audit_owner_mismatch
  \echo 'WARNING: the audit tables are not owned by' :"owner_role" '- default privileges only cover objects that role creates. Run migrations as the owner role.'
\endif
\echo 'Done. Next: set the password (\\password' :"app_role" ') and run: DATABASE_URL=<app url> npm run ops:verify-db'
