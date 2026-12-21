import { env } from "cloudflare:workers";
import { expect, test } from "vitest";
import { forTenant, withDatabase } from "../src/db/client";

test.runIf(env.HYPERDRIVE.user === "stockroom_connector")(
  "the Worker connects as a restricted role subject to RLS",
  async () => {
    await withDatabase(env.HYPERDRIVE.connectionString, async (client) => {
      const { rows } = await client.query(`
        SELECT rolname, rolbypassrls, rolsuper, rolcreaterole, rolcreatedb,
          has_database_privilege(current_database(), 'CREATE') AS create_schema,
          has_schema_privilege('public', 'CREATE') AS create_table
        FROM pg_roles WHERE rolname = current_user`);
      expect(rows).toEqual([{
        rolname: "stockroom_connector", rolbypassrls: false, rolsuper: false,
        rolcreaterole: false, rolcreatedb: false, create_schema: false, create_table: false,
      }]);
      for (const table of ["customers", "categories", "products", "orders", "order_items"]) {
        const result = await client.query(`
          SELECT has_table_privilege($1, privilege) AS allowed
          FROM unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE'])
            WITH ORDINALITY AS p(privilege, position) ORDER BY position`, [table]);
        expect(result.rows.map(row => row.allowed)).toEqual([true, true, true, true, false]);
      }
    });
  },
);

const integration = test.runIf(env.HYPERDRIVE.user === "stockroom_connector");
const ctx = { url: env.HYPERDRIVE.connectionString, orgId: "demo" };
for (const table of ["public.customers", "public.categories", "public.products",
  "public.orders", "public.order_items", "staging.flat_sales"]) {
  integration(`matrix: ${table} requires context and isolates reads and writes`, async () => {
    await withDatabase(ctx.url, async client => {
      const hidden = await client.query(`SELECT 1 FROM ${table} LIMIT 1`);
      expect(hidden.rowCount).toBe(0);
      const privileges = await client.query(
        "SELECT has_table_privilege($1,'TRUNCATE') AS allowed", [table]);
      expect(privileges.rows[0].allowed).toBe(false);
    });
    await forTenant(ctx, async client => {
      const visible = await client.query(`SELECT DISTINCT org_id FROM ${table}`);
      expect(visible.rows.map(r => r.org_id === ctx.orgId)).toEqual([true]);
      if (table === "staging.flat_sales") return;
      for (const sql of [
        `UPDATE ${table} SET org_id='other' WHERE org_id='other'`,
        `DELETE FROM ${table} WHERE org_id='other'`,
      ]) expect((await client.query(sql)).rowCount).toBe(0);
    });
    // Roll back even if an overly broad policy accepts the attempted write.
    if (table === "staging.flat_sales") {
      await expect(forTenant(ctx, client => client.query(
        "DELETE FROM staging.flat_sales WHERE false"))).rejects.toMatchObject({ code: "42501" });
    } else {
      await expect(forTenant(ctx, async client => {
        await client.query(`UPDATE ${table} SET org_id='forbidden' WHERE org_id=$1`, [ctx.orgId]);
        throw new Error("Cross-company update accepted");
      })).rejects.toMatchObject({ code: "42501" });
    }
  });
}

// Plain INSERT without RETURNING tests WITH CHECK independently of SELECT policies.
// All references exist in the second tenant, so a foreign key cannot mask a leak.
for (const [table, values] of Object.entries({
  company_settings: "'USD',1,100",
  customers: "'probe','Probe','probe@example.org','City'",
  categories: "90001,'Probe'",
  products: "'probe','Probe',1,1",
  orders: "'probe',CURRENT_DATE,'C01'",
  order_items: "'SO-11004',99,'P11',1,1",
})) {
  integration(`matrix: ${table} rejects a foreign insert`, async () => {
    await expect(forTenant(ctx, async client => {
      await client.query(`INSERT INTO public.${table} VALUES ($1,${values})`, ["other"]);
      throw new Error("Foreign insert accepted");
    })).rejects.toMatchObject({ code: "42501" });
  });
}
