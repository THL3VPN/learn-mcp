import { Client } from "pg";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes, randomInt } from "node:crypto";

// Requires initdb and pg_ctl on PATH. Never use a developer's database.
const dir = mkdtempSync(join(tmpdir(), "sales-"));
const data = join(dir, "data");
const port = randomInt(20000, 49000);
const password = randomBytes(24).toString("hex");
const passfile = join(dir, "password");
const url = `postgresql://postgres:${password}@127.0.0.1:${port}/postgres`;
const env = {
  ...process.env,
  MIGRATION_DATABASE_URL: url,
  SEED_ORG_ID: "other",
  EMBEDDINGS: "test",
  BETTER_AUTH_SECRET: randomBytes(32).toString("hex"),
  SALES_TEST_URL: url.replace("postgres:", "stockroom_connector:"),
};
const run = (file: string, ...args: string[]) =>
  execFileSync(process.execPath, [file, ...args], { env, stdio: "inherit" });
let started = false;
try {
  writeFileSync(passfile, password, { mode: 0o600 });
  execFileSync("initdb", [
    "-D",
    data,
    "-U",
    "postgres",
    "-A",
    "scram-sha-256",
    "--pwfile",
    passfile,
  ]);
  execFileSync("pg_ctl", [
    "-D",
    data,
    "-l",
    join(dir, "server.log"),
    "-o",
    `-c jit=off -p ${port} -h 127.0.0.1 -k ''`,
    "-w",
    "start",
  ]);
  started = true;
  // The superuser only bootstraps this disposable cluster. Test FORCE as a real owner.
  const admin = new Client({ connectionString: url });
  await admin.connect();
  try {
    await admin.query(`CREATE ROLE migration_owner LOGIN CREATEROLE PASSWORD '${password}'`);
    // The disposable migration owner cannot install untrusted extensions.
    await admin.query("CREATE EXTENSION vector");
    await admin.query("ALTER DATABASE postgres OWNER TO migration_owner");
    env.MIGRATION_DATABASE_URL = url.replace("postgres:", "migration_owner:");
    run("scripts/migrate.ts");
    await admin.query(`ALTER ROLE stockroom_connector PASSWORD '${password}'`);
    // A second local database shares cluster roles. Clone the migrated schema
    // before adding shared-only rows, then validate both migration ledgers.
    await admin.query("CREATE DATABASE dedicated TEMPLATE postgres OWNER migration_owner");
    Object.assign(env, {ENTERPRISE_MIGRATION_DATABASE_URL:env.MIGRATION_DATABASE_URL.replace(/\/postgres$/, "/dedicated")});
    run("scripts/migrate.ts","--all");
    run("scripts/register-tenant.ts","personal-u","HYPERDRIVE");
    run("scripts/register-tenant.ts","isolation-a","HYPERDRIVE");
    run("scripts/register-tenant.ts","other","HYPERDRIVE");
    run("scripts/register-tenant.ts","enterprise","HYPERDRIVE_ENTERPRISE");
    run("scripts/seed-company.ts");
    run("scripts/register-tenant.ts", "demo", "HYPERDRIVE");
    run("scripts/embed.ts");
    run("scripts/embed.ts"); // Replacing the same document must not duplicate rules.
    for (const [database, tenant, limit] of [["postgres","demo","10%"],["dedicated","enterprise","5%"]]) {
      const check = new Client({ connectionString: url.replace(/postgres$/, database) });
      await check.connect();
      try {
        const { rows } = await check.query("SELECT org_id, content, vector_dims(embedding) AS dims FROM policy_passages ORDER BY line");
        if (rows.length !== 5 || !rows[0].content.includes(limit) || rows.some(r => r.org_id !== tenant || r.dims !== 1024))
          throw new Error("Incorrect policy embedding or tenant");
      } finally { await check.end(); }
    }

    const owner = new Client({ connectionString: env.MIGRATION_DATABASE_URL });
    await owner.connect();
    try {
      const { rows } = await owner.query(`
        SELECT has_table_privilege(oid, 'TRUNCATE') AS truncate_allowed
        FROM pg_class WHERE relnamespace IN ('public'::regnamespace,'staging'::regnamespace)
        AND relkind='r'`);
      if (rows.some(r => r.truncate_allowed)) throw new Error("Owner can truncate");
      const hidden = await owner.query("SELECT 1 FROM public.orders LIMIT 1");
      if (hidden.rowCount) throw new Error("Owner bypasses FORCE");
    } finally {
      await owner.end();
    }

    if (process.argv.includes("--eval")) {
      run("scripts/eval-retrieval.ts", "--fixtures");
    } else
    if (process.argv.includes("--check-queries")) {
      // Only in the fresh local cluster. Run the same MCP assertions without RLS.
      await admin.query("ALTER ROLE stockroom_connector BYPASSRLS");
      run("node_modules/vitest/vitest.mjs", "run", "test/mcp.test.ts");
    } else {
      run("node_modules/vitest/vitest.mjs", "run");
    }
  } finally {
    await admin.end();
  }
} finally {
  if (started) execFileSync("pg_ctl", ["-D", data, "-m", "fast", "-w", "stop"]);
  rmSync(dir, { recursive: true, force: true });
}
