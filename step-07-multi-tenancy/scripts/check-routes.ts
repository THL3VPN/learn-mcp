// Read-only verification using the two local Hyperdrive connector URLs.
import { lookupRoute, tenantTransaction } from "../src/db/router.ts";
const binding = (name: string) => {
  const connectionString =
    process.env["CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_" + name];
  if (
    !connectionString ||
    new URL(connectionString).username !== "stockroom_connector"
  )
    throw new Error("Configure the restricted local connector for " + name);
  return { connectionString };
};
const env = {
  HYPERDRIVE: binding("HYPERDRIVE"),
  HYPERDRIVE_ENTERPRISE: binding("HYPERDRIVE_ENTERPRISE"),
};
for (const orgId of ["demo", "enterprise"]) {
  const route = await lookupRoute(env, orgId);
  const url = env[route.binding].connectionString;
  const transact = tenantTransaction(env, { ...route, orgId });
  const proof = await transact(
    async (client) =>
      (
        await client.query(
          `
 SELECT current_database() AS database, current_user AS connector,
 current_setting('app.tenant_id') AS company,
 (SELECT order_id FROM orders WHERE org_id=$1 ORDER BY order_date DESC,order_id DESC LIMIT 1) AS latest_order,
 (SELECT sales_threshold FROM company_settings WHERE org_id=$1) AS threshold`,
          [orgId],
        )
      ).rows[0],
  );
  console.log({ ...proof, endpoint: new URL(url).hostname.split(".")[0] });
}
