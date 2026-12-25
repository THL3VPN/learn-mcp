-- The runner switches to stockroom_owner on Neon. Only installation
-- requires the migration login. Restore the restricted role before DDL.
SET LOCAL ROLE NONE;
CREATE EXTENSION IF NOT EXISTS vector;
DO $$
BEGIN
  IF session_user = 'neondb_owner' THEN
    SET LOCAL ROLE stockroom_owner;
  END IF;
END $$;

CREATE TABLE public.policy_documents (
  org_id text NOT NULL CHECK (btrim(org_id) <> ''),
  document_id text NOT NULL CHECK (btrim(document_id) <> ''),
  title text NOT NULL CHECK (btrim(title) <> ''),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, document_id)
);

CREATE TABLE public.policy_passages (
  org_id text NOT NULL,
  document_id text NOT NULL,
  line integer NOT NULL CHECK (line > 0),
  content text NOT NULL CHECK (btrim(content) <> ''),
  embedding vector(1024) NOT NULL,
  embedding_model text NOT NULL CHECK (btrim(embedding_model) <> ''),
  PRIMARY KEY (org_id, document_id, line),
  FOREIGN KEY (org_id, document_id)
    REFERENCES public.policy_documents (org_id, document_id) ON DELETE CASCADE
);

DO $$
DECLARE target regclass;
BEGIN
  FOREACH target IN ARRAY ARRAY[
    'public.policy_documents'::regclass, 'public.policy_passages'::regclass
  ] LOOP
    EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', target);
    EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', target);
    EXECUTE format($policy$
      CREATE POLICY company_rows ON %s FOR ALL TO PUBLIC
      USING (org_id = current_setting('app.tenant_id', true))
      WITH CHECK (org_id = current_setting('app.tenant_id', true))
    $policy$, target);
    EXECUTE format('REVOKE TRUNCATE ON %s FROM PUBLIC, stockroom_connector, CURRENT_USER', target);
  END LOOP;
END $$;
GRANT SELECT, INSERT, UPDATE ON public.policy_documents TO stockroom_connector;
GRANT SELECT, INSERT, DELETE ON public.policy_passages TO stockroom_connector;

ALTER TABLE public.products
  ADD COLUMN description text,
  ADD COLUMN description_embedding vector(1024);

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
      ('P01','A4 paper ream','A stack of A4 sheets for printing and copying office documents.'),
      ('P02','A5 notebook','A compact notebook for handwritten notes and meeting records.'),
      ('P03','Blue pen pack','A pack of blue pens for everyday writing and completing forms.'),
      ('P04','Black marker','A black marker for making bold labels and visible markings.'),
      ('P05','Desk stapler','A desktop tool for fastening multiple sheets of paper together.'),
      ('P06','Box file','A storage file for organizing and protecting office paperwork.'),
      ('P07','Shipping labels','Labels for displaying delivery addresses on outgoing parcels.'),
      ('P08','Packing tape','Adhesive tape for sealing boxes and preparing packages for shipment.')
    ) AS sample(id, name, description)
    WHERE p.org_id = company AND p.product_id = sample.id AND p.product_name = sample.name;
  END LOOP;
  PERFORM set_config('app.tenant_id', previous_org, true);
END $$;
