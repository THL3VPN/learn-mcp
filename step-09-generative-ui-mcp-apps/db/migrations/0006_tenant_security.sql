-- Neon provisions the initial login with BYPASSRLS. Use it only to bootstrap
-- a non-login owner. Ownership changes roll back if any policy check fails.
DO $bootstrap$
BEGIN
  IF current_user = 'neondb_owner' THEN
    CREATE ROLE stockroom_owner NOLOGIN NOINHERIT NOBYPASSRLS;
    GRANT stockroom_owner TO neondb_owner;
    GRANT USAGE, CREATE ON SCHEMA public, staging TO stockroom_owner;
    ALTER TABLE public.customers OWNER TO stockroom_owner;
    ALTER TABLE public.products OWNER TO stockroom_owner;
    ALTER TABLE public.categories OWNER TO stockroom_owner;
    ALTER TABLE public.orders OWNER TO stockroom_owner;
    ALTER TABLE public.order_items OWNER TO stockroom_owner;
    ALTER TABLE staging.flat_sales OWNER TO stockroom_owner;
    ALTER TABLE public.schema_migrations OWNER TO stockroom_owner;
    SET LOCAL ROLE stockroom_owner;
  END IF;
END $bootstrap$;

-- The migration login owns these tables. FORCE does not constrain a BYPASSRLS role.
DO $$
DECLARE
  target regclass;
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname IN (current_user, 'stockroom_connector')
             AND (rolsuper OR rolbypassrls)) THEN
    RAISE EXCEPTION 'Use non-bypassing owner and connector roles';
  END IF;

  FOREACH target IN ARRAY ARRAY[
    'public.customers','public.categories','public.products','public.orders',
    'public.order_items','staging.flat_sales'
  ]::regclass[] LOOP
    EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', target);
    EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', target);
    EXECUTE format($policy$
      CREATE POLICY company_rows ON %s FOR ALL TO PUBLIC
      USING (org_id = current_setting('app.tenant_id', true))
      WITH CHECK (org_id = current_setting('app.tenant_id', true))
    $policy$, target);
  END LOOP;

  FOREACH target IN ARRAY ARRAY[
    'public.customers','public.categories','public.products','public.orders',
    'public.order_items','staging.flat_sales','public.schema_migrations'
  ]::regclass[] LOOP
    EXECUTE format('REVOKE TRUNCATE ON %s FROM PUBLIC, stockroom_connector, CURRENT_USER', target);
    IF has_table_privilege(current_user, target, 'TRUNCATE')
       OR has_table_privilege('stockroom_connector', target, 'TRUNCATE') THEN
      RAISE EXCEPTION 'Inherited TRUNCATE privilege';
    END IF;
  END LOOP;
END $$;

-- New routines created by this owner must be explicitly granted.
ALTER DEFAULT PRIVILEGES REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
