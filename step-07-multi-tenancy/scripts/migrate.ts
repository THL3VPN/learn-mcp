import { targets } from "../src/db/bindings.ts";
import { URL } from "node:url";
import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { setCompany, withDatabase } from "../src/db/client.ts";

const directory = new URL("../db/migrations/", import.meta.url);
async function run() {
  const entries = process.argv.includes("--all") ? Object.entries(targets) : [["HYPERDRIVE", targets.HYPERDRIVE] as const];
  const seen = new Set<string>();
  const databases = entries.map(([name, target]) => {
    const url = process.env[target.variable];
    if (!url) throw new Error("Set " + target.variable + " in .env.migrations");
    const parsed = new URL(url);
    const key = parsed.host + parsed.pathname;
    if (seen.has(key)) throw new Error("Duplicate migration database target");
    seen.add(key);
    return {name,url};
  });
  for (const {name,url} of databases) {
    console.log("Migrating",name);
    await migrate(url);
  }
}

async function migrate(url: string) {
  const audit = await readFile(new URL("./check-access.sql", import.meta.url), "utf8");
  const files = (await readdir(directory))
    .filter((f) => f.endsWith(".sql"))
    .sort();
  const migrations = await Promise.all(
    files.map(async (filename) => {
      if (!/^\d{4}_[a-z0-9_]+\.sql$/.test(filename))
        throw new Error("Expected filenames like 0001_flat_sales.sql");
      const sql = await readFile(new URL(filename, directory), "utf8");
      const checksum = createHash("sha256").update(sql).digest("hex");
      return { version: Number(filename.slice(0, 4)), filename, sql, checksum };
    }),
  );
  if (new Set(migrations.map((m) => m.version)).size !== migrations.length)
    throw new Error("Duplicate migration number");
  await withDatabase(url, async (client) => {
    // Session lock is released on disconnect. Use a direct Neon connection.
    await client.query("SELECT pg_advisory_lock(505001)");
    const owner = await client.query("SELECT to_regrole('stockroom_owner') IS NOT NULL AS ready");
    if (owner.rows[0].ready) await client.query("SET ROLE stockroom_owner");
    await client.query(`CREATE TABLE IF NOT EXISTS public.schema_migrations (
      version integer PRIMARY KEY, filename text NOT NULL UNIQUE,
      checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now()
    )`);
    const { rows } = await client.query(
      "SELECT version, filename, checksum FROM public.schema_migrations ORDER BY version",
    );
    for (const [i, row] of rows.entries()) {
      const m = migrations[i];
      if (
        !m ||
        row.version !== m.version ||
        row.filename !== m.filename ||
        row.checksum !== m.checksum
      )
        throw new Error(
          "Migration history differs from disk. Restore the applied files.",
        );
    }
    // SQL files contain statements only. The runner owns transaction boundaries.
    for (const m of migrations.slice(rows.length)) {
      console.log("Applying", m.filename);
      await client.query("BEGIN");
      try {
        await setCompany(client, process.env.MIGRATION_ORG_ID ?? "demo");
        await client.query(m.sql);
        if (m.version === 6 && (await client.query("SELECT current_user")).rows[0].current_user === "stockroom_owner")
          await client.query("SET ROLE stockroom_owner");
        if (m.version >= 6) await client.query(audit);
        await client.query(
          "INSERT INTO public.schema_migrations(version, filename, checksum) VALUES ($1,$2,$3)",
          [m.version, m.filename, m.checksum],
        );
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      }
    }
    await client.query(audit);
    console.log(
      "Applied",
      migrations.length - rows.length,
      "previously recorded",
      rows.length,
    );
  });
}

run().catch((error: unknown) => {
  const code = (error as NodeJS.ErrnoException)?.code;
  const message =
    error instanceof Error &&
    /^(Set (?:ENTERPRISE_)?MIGRATION|Expected filenames|Duplicate migration|Migration history)/.test(
      error.message,
    )
      ? error.message
      : "Check the direct Postgres URL, privileges and migration SQL.";
  console.error("Migration failed", code ?? "", message);
  process.exitCode = 1;
});
