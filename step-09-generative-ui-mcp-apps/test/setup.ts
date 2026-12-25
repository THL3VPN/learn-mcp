import sso from "../migrations/0002_sso.sql?raw";
import { env } from "cloudflare:workers";
import { beforeEach } from "vitest";
import sql from "../migrations/0001_auth.sql?raw";
beforeEach(async () => {
  if (
    !(await env.AUTH_DB.prepare(
      "SELECT name FROM sqlite_master WHERE name='user'",
    ).first())
  ) {
    await env.AUTH_DB.exec(sql.trim().replace(/\n+/g, "\n"));
    await env.AUTH_DB.exec(
      sso
        .replace(/^--.*$/gm, "")
        .replace(/\n/g, " ")
        .trim()
        .replace(/;/g, ";\n")
        .trim(),
    );
  }
});
