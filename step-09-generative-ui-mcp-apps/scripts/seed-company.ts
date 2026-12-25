import { setCompany, withDatabase } from "../src/db/client.ts";

// Operator-only CLI. The MCP server never accepts tenant IDs as tool inputs.
const url = process.env.MIGRATION_DATABASE_URL;
const org = process.env.SEED_ORG_ID?.trim();
if (!url || !org || /[\s:]/.test(org) || org === "demo") {
  throw new Error(
    "Set MIGRATION_DATABASE_URL and a non-demo SEED_ORG_ID in .env.migrations",
  );
}

const tables = [
  [
    "public.customers",
    "customer_id, customer_name, customer_email, customer_city",
  ],
  ["public.categories", "category_id, category"],
  ["public.products", "product_id, product_name, category_id, current_price, description"],
  ["public.orders", "order_id, order_date, customer_id"],
  ["public.order_items", "order_id, line_no, product_id, quantity, unit_price"],
  [
    "staging.flat_sales",
    "order_id, line_no, order_date, customer_id, customer_name, customer_email, customer_city, product_id, product_name, category, quantity, unit_price",
  ],
] as const;

await withDatabase(url, async (client) => {
  await client.query("BEGIN ISOLATION LEVEL SERIALIZABLE");
  try {
    if ((await client.query("SELECT current_user")).rows[0].current_user === "neondb_owner")
      await client.query("SET LOCAL ROLE stockroom_owner");
    await setCompany(client, org);
    for (const [table] of tables) {
      const existing = await client.query(
        `SELECT 1 FROM ${table} WHERE org_id = $1 LIMIT 1`,
        [org],
      );
      if (existing.rowCount) {
        await client.query("ROLLBACK");
        console.log("Company already has data. Nothing copied.");
        return;
      }
    }
    // Snapshot demo rows into transaction-private tables before switching back.
    await setCompany(client, "demo");
    for (const [table, columns] of tables) {
      await client.query(
        `CREATE TEMP TABLE seed_${table.split(".")[1]} ON COMMIT DROP AS
         SELECT ${columns} FROM ${table} WHERE org_id = $1`, ["demo"],
      );
    }
    await setCompany(client, org);
    for (const [table, columns] of tables) {
      const copied = await client.query(
        `INSERT INTO ${table} (org_id, ${columns})
         SELECT $1, ${columns} FROM pg_temp.seed_${table.split(".")[1]}`,
        [org],
      );
      if (!copied.rowCount) throw new Error("Missing demo data");
    }
    await client.query("COMMIT");
    console.log("Copied demo sales and staging rows.");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  }
}).catch(() => {
  console.error("Seed failed. Check connection, migrations and demo data.");
  process.exitCode = 1;
});
