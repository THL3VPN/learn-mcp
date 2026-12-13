import { env } from "cloudflare:workers";
import { beforeEach } from "vitest";
import sql from "../migrations/0001_auth.sql?raw";
beforeEach(async () => {
  if (
    !(await env.AUTH_DB.prepare(
      "SELECT name FROM sqlite_master WHERE name='user'",
    ).first())
  )
    await env.AUTH_DB.exec(sql.trim().replace(/\n+/g, "\n"));
});
