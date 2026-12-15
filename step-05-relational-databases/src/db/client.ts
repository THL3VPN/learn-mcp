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
