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
  SALES_TEST_URL: url,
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
    `-p ${port} -h 127.0.0.1 -k ''`,
    "-w",
    "start",
  ]);
  started = true;
  run("scripts/migrate.ts");
  run("scripts/seed-company.ts");
  run("node_modules/vitest/vitest.mjs", "run");
} finally {
  if (started) execFileSync("pg_ctl", ["-D", data, "-m", "fast", "-w", "stop"]);
  rmSync(dir, { recursive: true, force: true });
}
