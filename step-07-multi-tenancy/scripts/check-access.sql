-- Fail migrations rather than silently changing privileges on unrelated objects.
DO $$
BEGIN
  IF EXISTS (
    SELECT FROM pg_proc p
    WHERE p.prosecdef
      AND has_schema_privilege('stockroom_connector', p.pronamespace, 'USAGE')
      AND has_function_privilege('stockroom_connector', p.oid, 'EXECUTE')
  ) OR EXISTS (
    SELECT FROM pg_class c
    WHERE (c.relkind = 'm' OR (c.relkind = 'v' AND NOT EXISTS (
      SELECT FROM pg_options_to_table(c.reloptions)
      WHERE option_name='security_invoker' AND option_value::boolean
    )))
    AND c.relnamespace NOT IN ('pg_catalog'::regnamespace,'information_schema'::regnamespace)
    AND has_schema_privilege('stockroom_connector', c.relnamespace, 'USAGE')
    AND (has_table_privilege('stockroom_connector', c.oid, 'DELETE') OR has_any_column_privilege('stockroom_connector', c.oid, 'SELECT,INSERT,UPDATE,REFERENCES'))
  ) THEN
    RAISE EXCEPTION 'Unsafe connector grants';
  END IF;
END $$;
