CREATE TABLE public.customers (
  org_id text NOT NULL CHECK (btrim(org_id) <> ''),
  customer_id text NOT NULL CHECK (btrim(customer_id) <> ''),
  customer_name text NOT NULL CHECK (btrim(customer_name) <> ''),
  customer_email text NOT NULL CHECK (customer_email LIKE '_%@_%'),
  customer_city text NOT NULL CHECK (btrim(customer_city) <> ''),
  PRIMARY KEY (org_id, customer_id),
  UNIQUE (org_id, customer_email)
);
INSERT INTO public.customers
SELECT DISTINCT org_id, customer_id, customer_name, customer_email, customer_city
FROM staging.orders_2nf;

CREATE TABLE public.categories (
  org_id text NOT NULL CHECK (btrim(org_id) <> ''),
  category_id integer NOT NULL CHECK (category_id > 0),
  category text NOT NULL CHECK (btrim(category) <> ''),
  PRIMARY KEY (org_id, category_id),
  UNIQUE (org_id, category)
);
INSERT INTO public.categories
SELECT DISTINCT org_id, category_id, category FROM staging.products_2nf;

-- Moving the tables preserves the existing order_items foreign keys.
ALTER TABLE staging.orders_2nf SET SCHEMA public;
ALTER TABLE public.orders_2nf RENAME TO orders;
ALTER TABLE public.orders
  ADD FOREIGN KEY (org_id, customer_id) REFERENCES public.customers (org_id, customer_id),
  DROP COLUMN customer_name, DROP COLUMN customer_email, DROP COLUMN customer_city;

ALTER TABLE staging.products_2nf SET SCHEMA public;
ALTER TABLE public.products_2nf RENAME TO products;
ALTER TABLE public.products
  ADD FOREIGN KEY (org_id, category_id) REFERENCES public.categories (org_id, category_id),
  DROP COLUMN category;

-- Check every expanded line, including the original sale price, before cleanup.
DO $$
BEGIN
  IF EXISTS (
    SELECT org_id, order_id, line_no, product_id, quantity, unit_price
    FROM staging.sales_1nf
    EXCEPT
    SELECT org_id, order_id, line_no, product_id, quantity, unit_price
    FROM public.order_items
  ) THEN
    RAISE EXCEPTION 'Missing or changed sale lines';
  END IF;
END $$;
DROP TABLE staging.sales_1nf;
