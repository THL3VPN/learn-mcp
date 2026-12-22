CREATE TABLE public.company_settings (
  org_id text PRIMARY KEY CHECK (org_id <> ''),
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  fiscal_year_start smallint NOT NULL CHECK (fiscal_year_start BETWEEN 1 AND 12),
  sales_threshold numeric(14,2) NOT NULL CHECK (sales_threshold >= 0)
);
ALTER TABLE public.company_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.company_settings FORCE ROW LEVEL SECURITY;
CREATE POLICY company_rows ON public.company_settings
  USING (org_id = current_setting('app.tenant_id', true))
  WITH CHECK (org_id = current_setting('app.tenant_id', true));
REVOKE TRUNCATE ON public.company_settings FROM PUBLIC, stockroom_connector, CURRENT_USER;
GRANT SELECT, INSERT, UPDATE ON public.company_settings TO stockroom_connector;
