import { targets, type Binding } from "../src/db/bindings.ts";
import { forTenant } from "../src/db/client.ts";

const [orgId, name] = process.argv.slice(2);
const url = process.env.MIGRATION_DATABASE_URL;
if (!url || !orgId || /[\s:]/.test(orgId) || !Object.hasOwn(targets, name))
  throw new Error("Provide an organization ID and an approved binding name.");
const { tier } = targets[name as Binding];
// Never redirect an existing company without a separate data cutover.
await forTenant({ orgId, url }, async (client) => {
  if (
    (await client.query("SELECT current_user")).rows[0].current_user ===
    "neondb_owner"
  )
    await client.query("SET LOCAL ROLE stockroom_owner");
  await client.query(
    "INSERT INTO tenants(org_id,tier,binding_name) VALUES ($1,$2,$3) ON CONFLICT (org_id) DO NOTHING",
    [orgId, tier, name],
  );
  const result = await client.query(
    "SELECT 1 FROM tenants WHERE org_id=$1 AND tier=$2 AND binding_name=$3",
    [orgId, tier, name],
  );
  if (!result.rowCount) throw new Error("Existing route differs");
}).catch(() => {
  console.error(
    "Registration failed. Check the database, organization and binding assignment.",
  );
  process.exitCode = 1;
});
