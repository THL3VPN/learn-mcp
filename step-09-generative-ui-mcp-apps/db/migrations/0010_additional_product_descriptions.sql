-- Discover existing company IDs only. All product writes run under FORCE RLS.
DO $$
DECLARE
  previous_org text := current_setting('app.tenant_id');
  companies text[];
  company text;
BEGIN
  SET LOCAL ROLE NONE;
  SELECT array_agg(DISTINCT org_id) INTO companies FROM public.products;
  IF session_user = 'neondb_owner' THEN
    SET LOCAL ROLE stockroom_owner;
  END IF;
  FOREACH company IN ARRAY coalesce(companies, ARRAY[]::text[]) LOOP
    PERFORM set_config('app.tenant_id', company, true);
    UPDATE public.products AS p SET description = sample.description
    FROM (VALUES
      ('P09','Red marker','A red marker for highlighting corrections and marking labels in red.'),
      ('P10','Green marker','A green marker for color coding labels and writing signs in green.'),
      ('P11','Thermal label printer','A printer that uses heat to produce labels for parcels and inventory.'),
      ('S-P01','Ledger','A record book for tracking business transactions and account balances.')
    ) AS sample(id, name, description)
    WHERE p.org_id = company AND p.product_id = sample.id AND p.product_name = sample.name
      AND p.description IS NULL;
  END LOOP;
  PERFORM set_config('app.tenant_id', previous_org, true);
END $$;
