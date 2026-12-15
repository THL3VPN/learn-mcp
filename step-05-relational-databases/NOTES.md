https://learn-mcp-step-05.johntmoy13.workers.dev/mcp

# Stockroom sales normalization

The original [spreadsheet migration](db/migrations/0001_flat_sales.sql) keeps 977 rows in
`staging.flat_sales` for comparison. All examples below use the fictional company
`demo`. Run the numbered files in order with `npm run db:migrate` using a direct
Neon owner connection in `.env.migrations`. The runner records each file once.

## 1NF — One value per cell

Each field should contain one value at the chosen level of detail.
In order SO-11001, `product_id` contains `P04|P09` and `product_name`
contains `Black marker|Red marker`. The same problem occurs in SO-11002 and SO-11003.

[0002](db/migrations/0002_first_normal_form.sql) pairs IDs and names by position,
then numbers the lines inside each company and order. The source specifies the
quantity and price **per product**. SO-11001 becomes six black markers and six red
markers at PKR 160 each, worth PKR 1,920 in total. Three packed rows become six
lines. After 3NF the intermediate table is removed. Check the final lines with

```sql
SELECT i.line_no, i.product_id, p.product_name, i.quantity, i.unit_price
FROM order_items i JOIN products p USING (org_id, product_id)
WHERE i.org_id = 'demo' AND i.order_id = 'SO-11001'
ORDER BY i.line_no;
```

## 2NF — Depend on the whole key

A table in 1NF must have no non-key attribute that depends on just part of a
candidate key. In the expanded spreadsheet the key is
`(org_id, order_id, line_no)`. The pair `(org_id, order_id)` already determines
`order_date`, `customer_id`, `customer_name`, `customer_email` and `customer_city`.
Changing the line number cannot change the order header.

[0003](db/migrations/0003_second_normal_form.sql) moves these fields to
`staging.orders_2nf`. The source documents C01's move, so the demo uses Islamabad
as the current city even though 69 orders still say Lahore. The raw evidence stays intact.

The same migration also extracts the catalog into `staging.products_2nf`.
The dependency of `product_name` and `category` on `(org_id, product_id)` is
transitive through the line's product ID. Extracting it here anticipates 3NF.
Each company gets its own category IDs. With no catalog price list available,
the latest observed sale initializes each product's `current_price`.

The remaining `order_items` rows describe the product, quantity and price for a
particular line. **Keep unit_price on the line.** If a marker sold at PKR 160
and its catalog price becomes PKR 180, the six markers already sold still
contributed PKR 960. The initial values may match, but the agreed sale price
is a historical fact about the line. Calculate revenue with `SUM(quantity * unit_price)`.

## 3NF — Remove transitive dependencies

For each nontrivial dependency, the determinant must be a superkey or the
dependent attribute must belong to a candidate key. Here that means moving
descriptive facts to the row that owns them.

- In the order header, `(org_id, customer_id)` determines `customer_name`,
  `customer_email` and `customer_city`. Those values would repeat on every order.
- In the catalog, `(org_id, category_id)` determines `category`. A category
  rename should take one edit even when it covers several products.

[0004](db/migrations/0004_third_normal_form.sql) populates customers and categories,
moves the headers and catalog into the public schema and removes the repeated
columns. It checks the expanded lines before dropping the temporary 1NF table.
Each key includes the company. An order in company A cannot reference a customer
that exists only in company B. Queries still need a company filter to restrict reads.

## Entity relationships

Each PK, FK and UK includes org_id. On order_items the two foreign keys are
(org_id, order_id) and (org_id, product_id).

```mermaid
erDiagram
  customers ||--o{ orders : places
  orders ||--o{ order_items : contains
  products ||--o{ order_items : appears_on
  categories ||--o{ products : groups
  customers {
    text org_id PK,UK
    text customer_id PK
    text customer_name
    text customer_email UK
    text customer_city
  }
  categories {
    text org_id PK,UK
    int category_id PK
    text category UK
  }
  products {
    text org_id PK,FK
    text product_id PK
    text product_name
    int category_id FK
    numeric current_price
  }
  orders {
    text org_id PK,FK
    text order_id PK
    date order_date
    text customer_id FK
  }
  order_items {
    text org_id PK,FK
    text order_id PK,FK
    int line_no PK
    text product_id FK
    int quantity
    numeric unit_price
  }
```

## Verify and copy the sample

The disposable PostgreSQL run produced 7 customers, 6 categories, 11 products,
491 orders and 980 items. Neon dev returned the same 980 items and PKR 7,369,400.
Check both interpretations of the spreadsheet independently.

```sql
SELECT sum(quantity * unit_price * cardinality(string_to_array(product_id, '|'))) AS raw_pkr
FROM staging.flat_sales WHERE org_id = 'demo';

SELECT count(*) AS lines, sum(quantity * unit_price) AS normalized_pkr
FROM order_items WHERE org_id = 'demo';
```

To seed an empty company, open the Step 05 AUTH_DB for the same environment.
Find the organization selected at sign-in using this read-only D1 query.

```sql
SELECT id, name, slug FROM organization ORDER BY name;
```

Set `SEED_ORG_ID` in the ignored `.env.migrations` to that organization's exact
ID. Check that `MIGRATION_DATABASE_URL` targets the matching Neon branch.
Run `npm run db:seed` inside this folder. This operator script copies the five
sales tables and the original staging rows in one transaction. It skips any
company with existing data. It neither creates memberships nor grants access.
The signed-in tools must use the verified organization and filter every query.

## Reflection

- What I learned — Sql database , how to run query using sql editor. How to create and view sql tables.
- What was hard and how I got past it — Managing Neon branches and troubleshooting the missing Worker and empty organization table
- What I will learn next on my own — I will explore PostgreSQL and see what is available in Neon free plan.
