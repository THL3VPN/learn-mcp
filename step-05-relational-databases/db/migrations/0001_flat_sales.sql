-- Fictional wholesale stationery sales. Prices are in PKR.
CREATE SCHEMA staging;

CREATE TABLE staging.flat_sales (
  org_id text NOT NULL,
  order_id text NOT NULL,
  line_no integer NOT NULL CHECK (line_no > 0),
  order_date date NOT NULL,
  customer_id text NOT NULL,
  customer_name text NOT NULL,
  customer_email text NOT NULL,
  customer_city text NOT NULL,
  product_id text NOT NULL,
  product_name text NOT NULL,
  category text NOT NULL,
  quantity integer NOT NULL CHECK (quantity > 0),
  unit_price numeric(12,2) NOT NULL CHECK (unit_price > 0),
  PRIMARY KEY (org_id, order_id, line_no)
);

-- One or two orders per day, each with one to three distinct lines.
-- C01 moved to Islamabad, but the clerk corrected only one order.
WITH customers (id, name, email, city) AS (
  VALUES (1,'Ayesha Khan','ayesha@example.com','Lahore'),
         (2,'Bilal Ahmed','bilal@example.com','Karachi'),
         (3,'Hira Malik','hira@example.com','Multan'),
         (4,'Omar Shah','omar@example.com','Peshawar'),
         (5,'Sana Ali','sana@example.com','Quetta'),
         (6,'Zain Raza','zain@example.com','Faisalabad'),
         (7,'Mariam Noor','mariam@example.com','Rawalpindi')
), products (id, name, category, price) AS (
  VALUES (1,'A4 paper ream','Paper',1450),
         (2,'A5 notebook','Paper',320),
         (3,'Blue pen pack','Writing',480),
         (4,'Black marker','Writing',160),
         (5,'Desk stapler','Office supplies',850),
         (6,'Box file','Filing',390),
         (7,'Shipping labels','Packaging',610),
         (8,'Packing tape','Packaging',240)
), orders AS (
  SELECT d, d * 2 + slot AS n
  FROM generate_series(0,364) AS days(d)
  CROSS JOIN LATERAL generate_series(1,1 + (d % 3) % 2) AS slots(slot)

)
INSERT INTO staging.flat_sales
SELECT 'demo', 'SO-' || (10000 + n), line, DATE '2025-01-01' + d,
       'C0' || c.id, c.name, c.email,
       CASE WHEN n = 1 THEN 'Islamabad' ELSE c.city END,
       'P0' || p.id, p.name, p.category, 1 + (n * 7 + line * 3) % 24, p.price
FROM orders
JOIN customers c ON c.id = 1 + (n - 1) % 7
CROSS JOIN LATERAL generate_series(1, 1 + n % 3) AS lines(line)
JOIN products p ON p.id = 1 + (n * 3 + line) % 8;

-- Three malformed spreadsheet lines. Each product has the same quantity
-- and unit price on its line. Split IDs and names together by position.
INSERT INTO staging.flat_sales VALUES
('demo','SO-11001',1,'2025-03-08','C02','Bilal Ahmed','bilal@example.com','Karachi',
 'P04|P09','Black marker|Red marker','Writing',6,160),
('demo','SO-11002',1,'2025-07-11','C03','Hira Malik','hira@example.com','Multan',
 'P04|P10','Black marker|Green marker','Writing',12,160),
('demo','SO-11003',1,'2025-11-24','C04','Omar Shah','omar@example.com','Peshawar',
 'P09|P10','Red marker|Green marker','Writing',4,160),
-- The only sale of P11 makes the deletion anomaly easy to reproduce.
('demo','SO-11004',1,'2025-12-31','C05','Sana Ali','sana@example.com','Quetta',
 'P11','Thermal label printer','Equipment',1,28500);
