-- Only the shared database is authoritative for routing.
CREATE TABLE public.tenants (
  org_id text PRIMARY KEY CHECK (org_id <> ''),
  tier text NOT NULL CHECK (tier IN ('shared','enterprise')),
  binding_name text NOT NULL,
  CHECK ((tier = 'shared' AND binding_name = 'HYPERDRIVE')
      OR (tier = 'enterprise' AND binding_name ~ '^HYPERDRIVE_[A-Z0-9_]+$'))
);
CREATE UNIQUE INDEX one_company_per_dedicated_binding ON public.tenants(binding_name)
  WHERE tier = 'enterprise';
ALTER TABLE public.tenants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tenants FORCE ROW LEVEL SECURITY;
CREATE POLICY company_rows ON public.tenants
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));
REVOKE TRUNCATE ON public.tenants FROM PUBLIC, stockroom_connector, CURRENT_USER;
GRANT SELECT ON public.tenants TO stockroom_connector;
