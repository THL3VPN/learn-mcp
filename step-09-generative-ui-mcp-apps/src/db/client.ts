import { Client } from "pg";

export async function withDatabase<T>(
  connectionString: string,
  run: (client: Client) => Promise<T>,
): Promise<T> {
  if (!connectionString) throw new Error("Missing Postgres connection string");
  const client = new Client({
    connectionString,
    connectionTimeoutMillis: 10000,
  });
  // Errors outside an active query are emitted separately. Never log the URL.
  client.on("error", () => console.error("Postgres connection lost"));
  try {
    await client.connect();
    return await run(client);
  } finally {
    await client.end();
  }
}

export async function setCompany(client: Client, orgId: string) {
  if (!orgId || /[\s:]/.test(orgId)) throw new Error("Invalid company context");
  await client.query("SELECT set_config('app.tenant_id', $1, true)", [orgId]);
}

export function forTenant<T>(
  ctx: { orgId: string; url: string },
  fn: (client: Client) => Promise<T>,
): Promise<T> {
  return withDatabase(ctx.url, async client => {
    await client.query("BEGIN");
    try {
      await setCompany(client, ctx.orgId);
      const value = await fn(client);
      await client.query("COMMIT");
      return value;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    }
  });
}
