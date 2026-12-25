import type { Client } from "pg";
import { targets, type Binding } from "./bindings.ts";
import { forTenant } from "./client.ts";

export type Route = { tier: "shared" | "enterprise"; binding: Binding };
export type Databases = {
  HYPERDRIVE: Pick<Hyperdrive, "connectionString">;
} & Partial<Record<Binding, Pick<Hyperdrive, "connectionString">>>;
export type Transaction = <T>(
  run: (client: Client) => Promise<T>,
) => Promise<T>;

export async function lookupRoute(
  env: Databases,
  orgId: string,
): Promise<Route> {
  const row = await forTenant(
    { orgId, url: env.HYPERDRIVE.connectionString },
    async (client) =>
      (
        await client.query<{ tier: string; binding_name: string }>(
          "SELECT tier, binding_name FROM public.tenants WHERE org_id=$1",
          [orgId],
        )
      ).rows[0],
  );
  if (!row || !Object.hasOwn(targets, row.binding_name))
    throw new Error("Company route unavailable");
  const binding = row.binding_name as Binding;
  const { tier } = targets[binding];
  if (tier !== row.tier) throw new Error("Inconsistent company route");
  return { tier, binding };
}

export function tenantTransaction(
  env: Databases,
  ctx: Route & { orgId: string },
): Transaction {
  const { orgId, binding, tier } = ctx;
  if (!Object.hasOwn(targets, binding) || targets[binding].tier !== tier)
    throw new Error("Invalid database binding");
  const url = env[binding]?.connectionString;
  if (
    !url ||
    (tier === "enterprise" && url === env.HYPERDRIVE.connectionString)
  )
    throw new Error("Company database unavailable");
  return async (run) => {
    const result = await forTenant({ orgId, url }, run);
    // Emit only after the business transaction commits. No SQL, credentials or rows.
    console.info({ tenant: "org:" + orgId, event: "business_transaction", binding });
    return result;
  };
}
