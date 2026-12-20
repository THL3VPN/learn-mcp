-- Preserve the raw spreadsheet for compare_designs.
CREATE TABLE staging.sales_1nf (
  LIKE staging.flat_sales INCLUDING CONSTRAINTS,
  PRIMARY KEY (org_id, order_id, line_no),
  CHECK (product_id <> '' AND product_id NOT LIKE '%|%'),
  CHECK (product_name <> '' AND product_name NOT LIKE '%|%')
);

-- Parallel unnest pairs fields by position. Unequal arrays produce a
-- NULL and fail the inherited NOT NULL constraints instead of dropping data.
INSERT INTO staging.sales_1nf
SELECT org_id, order_id,
       row_number() OVER (PARTITION BY org_id, order_id ORDER BY line_no, pos),
       order_date, customer_id, customer_name, customer_email, customer_city,
       trim(id), trim(label), category, quantity, unit_price
FROM staging.flat_sales
CROSS JOIN LATERAL unnest(string_to_array(product_id, '|'),
                          string_to_array(product_name, '|'))
  WITH ORDINALITY AS parts(id, label, pos);
