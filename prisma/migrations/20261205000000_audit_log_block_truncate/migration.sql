-- Append-only audit trail, completed: the row-level triggers already refuse UPDATE and DELETE on
-- "AuditLog" and "PlatformAuditLog". TRUNCATE skips row triggers, so it gets a statement-level
-- trigger of its own (this also covers TRUNCATE ... CASCADE from a referenced table).
-- Nothing in the application truncates these tables.

CREATE OR REPLACE FUNCTION audit_log_block_truncate() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION '% is append-only (TRUNCATE blocked)', TG_TABLE_NAME USING ERRCODE = 'insufficient_privilege';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER audit_log_block_truncate
  BEFORE TRUNCATE ON "AuditLog"
  FOR EACH STATEMENT EXECUTE FUNCTION audit_log_block_truncate();

CREATE TRIGGER platform_audit_log_block_truncate
  BEFORE TRUNCATE ON "PlatformAuditLog"
  FOR EACH STATEMENT EXECUTE FUNCTION audit_log_block_truncate();
