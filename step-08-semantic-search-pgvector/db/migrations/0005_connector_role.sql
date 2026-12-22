-- Set a unique login password separately on each branch.
CREATE ROLE stockroom_connector LOGIN NOBYPASSRLS NOCREATEDB NOCREATEROLE NOINHERIT;
GRANT USAGE ON SCHEMA public, staging TO stockroom_connector;
GRANT SELECT ON staging.flat_sales TO stockroom_connector;
GRANT SELECT, INSERT, UPDATE, DELETE ON
  public.customers, public.categories, public.products, public.orders, public.order_items
TO stockroom_connector;

-- Fail closed if existing PUBLIC grants allow schema changes.
DO $$
BEGIN
  IF has_database_privilege('stockroom_connector', current_database(), 'CREATE')
     OR EXISTS (SELECT FROM pg_namespace
                WHERE has_schema_privilege('stockroom_connector', oid, 'CREATE')) THEN
    RAISE EXCEPTION 'Unexpected connector CREATE privileges';
  END IF;
END $$;
