import { env } from "cloudflare:workers";
import { expect, test } from "vitest";
import {
  lookupRoute,
  tenantTransaction,
  type Databases,
} from "../src/db/router";
import { forTenant } from "../src/db/client";
import { resolveTenant } from "../src/tenant";

const dedicated = {
  orgId: "enterprise",
  tier: "enterprise",
  binding: "HYPERDRIVE_ENTERPRISE",
} as const;
const integration = test.runIf(env.HYPERDRIVE.user === "stockroom_connector");

test("missing, aliased or inconsistent dedicated bindings never fall back", () => {
  const shared = { connectionString: "postgresql://localhost/shared" };
  const db: Databases = { HYPERDRIVE: shared };
  expect(() => tenantTransaction(db, dedicated)).toThrow();
  expect(() =>
    tenantTransaction({ ...db, HYPERDRIVE_ENTERPRISE: shared }, dedicated),
  ).toThrow();
  expect(() =>
    tenantTransaction(db, { ...dedicated, binding: "HYPERDRIVE" }),
  ).toThrow();
});

integration(
  "verified membership routes once to a dedicated database and scopes every transaction",
  async () => {
    await env.AUTH_DB.exec(
      "INSERT INTO organization VALUES ('enterprise','Enterprise','enterprise',NULL,0,NULL);",
    );
    await env.AUTH_DB.exec(
      "INSERT INTO user VALUES ('router','Router','router@example.org',1,NULL,0,0);",
    );
    await env.AUTH_DB.exec(
      "INSERT INTO member VALUES ('route','enterprise','router','member',0);",
    );
    const claims = {
      sub: "router",
      orgId: "enterprise",
      exp: 2000000000,
      tier: "shared",
      binding: "HYPERDRIVE",
    };
    let lookups = 0;
    const result = await resolveTenant(env.AUTH_DB, claims, (id) => {
      lookups++;
      return lookupRoute(env, id);
    });
    expect(lookups).toBe(1);
    if (result.status !== 200) throw Error("Expected registered organization");
    expect(result.tenant).toMatchObject(dedicated);
    const transact = tenantTransaction(env, result.tenant);
    await transact(async (client) => {
      const check = await client.query(
        "SELECT current_database() AS db,current_setting('app.tenant_id') AS org",
      );
      expect(check.rows[0]).toEqual({ db: "dedicated", org: "enterprise" });
      await client.query(
        "INSERT INTO company_settings VALUES ($1,'USD',1,10) ON CONFLICT (org_id) DO NOTHING",
        [claims.orgId],
      );
    });
    await forTenant(
      { orgId: claims.orgId, url: env.HYPERDRIVE.connectionString },
      async (client) => {
        expect(
          (
            await client.query(
              "SELECT * FROM company_settings WHERE org_id=$1",
              [claims.orgId],
            )
          ).rowCount,
        ).toBe(0);
      },
    );
    const route = await lookupRoute(env, "other");
    expect(route).toEqual({ tier: "shared", binding: "HYPERDRIVE" });
    await tenantTransaction(env, { ...route, orgId: "other" })(
      async (client) => {
        expect(
          (
            await client.query(
              "SELECT current_database() AS db,current_setting('app.tenant_id') AS org",
            )
          ).rows[0],
        ).toEqual({ db: "postgres", org: "other" });
        expect((await client.query("SELECT org_id FROM tenants")).rows).toEqual(
          [{ org_id: "other" }],
        );
      },
    );
    await expect(lookupRoute(env, "unregistered")).rejects.toThrow();
    await expect(
      transact((client) => client.query("UPDATE tenants SET tier='shared'")),
    ).rejects.toMatchObject({ code: "42501" });
  },
);
