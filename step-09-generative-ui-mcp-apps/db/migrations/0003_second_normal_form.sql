-- One header per order. Resolve the documented move in the demo only.
CREATE TABLE staging.orders_2nf (
  org_id text NOT NULL CHECK (btrim(org_id) <> ''),
  order_id text NOT NULL CHECK (btrim(order_id) <> ''),
  order_date date NOT NULL,
  customer_id text NOT NULL,
  customer_name text NOT NULL,
  customer_email text NOT NULL,
  customer_city text NOT NULL,
  PRIMARY KEY (org_id, order_id)
);
INSERT INTO staging.orders_2nf
SELECT DISTINCT org_id, order_id, order_date, customer_id, customer_name,
       customer_email, CASE WHEN org_id = 'demo' AND customer_id = 'C01'
                            THEN 'Islamabad' ELSE customer_city END
FROM staging.sales_1nf;

CREATE TABLE staging.products_2nf (
  org_id text NOT NULL CHECK (btrim(org_id) <> ''),
  product_id text NOT NULL CHECK (btrim(product_id) <> ''),
  product_name text NOT NULL CHECK (btrim(product_name) <> ''),
  category_id integer NOT NULL CHECK (category_id > 0),
  category text NOT NULL,
  current_price numeric(12,2) NOT NULL CHECK (current_price > 0),
  PRIMARY KEY (org_id, product_id)
);
-- No separate price list was supplied. Initialize from the latest sale.
WITH catalog AS (
  SELECT DISTINCT org_id, product_id, product_name, category,
         first_value(unit_price) OVER (
           PARTITION BY org_id, product_id
           ORDER BY order_date DESC, order_id DESC, line_no DESC
         ) AS current_price
  FROM staging.sales_1nf
)
INSERT INTO staging.products_2nf
SELECT org_id, product_id, product_name,
       dense_rank() OVER (PARTITION BY org_id ORDER BY category),
       category, current_price
FROM catalog;

CREATE TABLE public.order_items (
  org_id text NOT NULL,
  order_id text NOT NULL,
  line_no integer NOT NULL CHECK (line_no > 0),
  product_id text NOT NULL,
  quantity integer NOT NULL CHECK (quantity > 0),
  unit_price numeric(12,2) NOT NULL CHECK (unit_price > 0),
  PRIMARY KEY (org_id, order_id, line_no),
  FOREIGN KEY (org_id, order_id) REFERENCES staging.orders_2nf (org_id, order_id),
  FOREIGN KEY (org_id, product_id) REFERENCES staging.products_2nf (org_id, product_id)
);
INSERT INTO public.order_items
SELECT org_id, order_id, line_no, product_id, quantity, unit_price
FROM staging.sales_1nf;
