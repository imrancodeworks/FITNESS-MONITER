-- Tenant isolation check (read-only). Safe to paste into the Supabase SQL editor.
-- Every gym's rows share tables and are separated by "gymId". This finds any row whose
-- linked row (via a foreign key) belongs to a DIFFERENT gym, any row with no gym, and
-- payment allocations that join a payment and a membership from different gyms.
-- Staff references may cross gyms only for the platform admin or a chain owner inside their chain.
-- Expected result: every "clashes" value is 0.
DO $$
DECLARE
  fk record;
  n bigint;
  total bigint := 0;
BEGIN
  DROP TABLE IF EXISTS tenant_check;
  CREATE TEMP TABLE tenant_check (check_name text, clashes bigint);

  -- 1. Foreign keys where both the child and the parent table carry "gymId".
  FOR fk IN
    SELECT c.conrelid::regclass::text AS child, a.attname AS child_col,
           c.confrelid::regclass::text AS parent, af.attname AS parent_col
    FROM pg_constraint c
    JOIN pg_attribute a  ON a.attrelid = c.conrelid  AND a.attnum = c.conkey[1]
    JOIN pg_attribute af ON af.attrelid = c.confrelid AND af.attnum = c.confkey[1]
    WHERE c.contype = 'f' AND array_length(c.conkey, 1) = 1 AND a.attname <> 'gymId'
      AND EXISTS (SELECT 1 FROM pg_attribute x WHERE x.attrelid = c.conrelid  AND x.attname = 'gymId' AND NOT x.attisdropped)
      AND EXISTS (SELECT 1 FROM pg_attribute y WHERE y.attrelid = c.confrelid AND y.attname = 'gymId' AND NOT y.attisdropped)
  LOOP
    IF fk.parent = '"User"' THEN
      -- A staff reference (who recorded it) may cross gyms only for the platform admin
      -- or a chain owner acting inside their own chain (e.g. after "Open branch").
      EXECUTE format('SELECT count(*) FROM %s ch JOIN "User" p ON p.%I = ch.%I JOIN "Gym" g ON g.id = ch."gymId"
                      WHERE ch."gymId" IS DISTINCT FROM p."gymId"
                        AND p.role <> ''SUPER_ADMIN''
                        AND NOT (p.role = ''CHAIN_OWNER'' AND p."organizationId" IS NOT NULL AND p."organizationId" = g."organizationId")',
                     fk.child, fk.parent_col, fk.child_col) INTO n;
    ELSE
      EXECUTE format('SELECT count(*) FROM %s ch JOIN %s p ON p.%I = ch.%I WHERE ch."gymId" IS DISTINCT FROM p."gymId"',
                     fk.child, fk.parent, fk.parent_col, fk.child_col) INTO n;
    END IF;
    INSERT INTO tenant_check VALUES (fk.child || '.' || fk.child_col || ' -> ' || fk.parent, n);
    total := total + n;
  END LOOP;

  -- 2. Rows with no gym at all (every tenant table should have one).
  FOR fk IN
    SELECT table_name FROM information_schema.columns
    WHERE table_schema = 'public' AND column_name = 'gymId' AND is_nullable = 'YES'
  LOOP
    EXECUTE format('SELECT count(*) FROM %I WHERE "gymId" IS NULL', fk.table_name) INTO n;
    INSERT INTO tenant_check VALUES (fk.table_name || ' rows without gymId (nullable column)', n);
  END LOOP;

  -- 3. Allocations have no gymId of their own: the payment and membership must share a gym.
  SELECT count(*) INTO n FROM "PaymentAllocation" pa
    JOIN "Payment" p ON p.id = pa."paymentId" JOIN "Membership" m ON m.id = pa."membershipId"
    WHERE p."gymId" <> m."gymId";
  INSERT INTO tenant_check VALUES ('PaymentAllocation payment vs membership gym', n);
  total := total + n;

  -- 4. Staff linked to a chain must work at a gym of that same chain.
  SELECT count(*) INTO n FROM "User" u JOIN "Gym" g ON g.id = u."gymId"
    WHERE u."organizationId" IS NOT NULL AND g."organizationId" IS DISTINCT FROM u."organizationId";
  INSERT INTO tenant_check VALUES ('User chain vs their gym chain', n);
  total := total + n;

  RAISE NOTICE 'TOTAL CROSS-GYM CLASHES: %', total;
END $$;
SELECT * FROM tenant_check ORDER BY clashes DESC, check_name;
