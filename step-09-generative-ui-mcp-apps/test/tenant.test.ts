import { expect, test } from "vitest";
import { env } from "cloudflare:workers";
import {
  resolveTenant, tenantEnvelopeSchema, tenantKey, tenantObjectName,
  type TenantContext, type TenantEnvelope,
} from "../src/tenant";

const ctx: TenantContext = {
  orgId: "alpha", userId: "alice", role: "member", tier: "shared", binding:"HYPERDRIVE",
};

test("KV keys and object names separate companies and users", () => {
  const other = { ...ctx, orgId: "beta" };
  expect(tenantKey(ctx, "settings")).toBe("org:alpha:settings");
  expect(tenantKey(other, "settings")).toBe("org:beta:settings");
  expect(tenantObjectName(ctx)).toBe("org:alpha:user:alice");
  expect(tenantObjectName(other)).toBe("org:beta:user:alice");
  expect(tenantObjectName({ ...ctx, userId: "bob" })).toBe("org:alpha:user:bob");
});

test("empty and ambiguous key segments are rejected", () => {
  for (const part of ["", " ", "a:b"]) {
    expect(() => tenantKey(ctx, part)).toThrow();
    expect(() => tenantObjectName({ ...ctx, userId: part })).toThrow();
    expect(() => tenantKey({ ...ctx, orgId: part }, "settings")).toThrow();
  }
});

test("envelopes carry three required IDs and no cached authority", () => {
  const envelope: TenantEnvelope = {
    orgId: ctx.orgId, userId: ctx.userId, requestId: "req-1",
  };
  expect(tenantEnvelopeSchema.parse(envelope)).toEqual(envelope);
  for (const key of Object.keys(envelope))
    expect(tenantEnvelopeSchema.safeParse({ ...envelope, [key]: "" }).success).toBe(false);
  for (const extra of [{ role: "admin" }, { tier: "enterprise" }])
    expect(tenantEnvelopeSchema.safeParse({ ...envelope, ...extra }).success).toBe(false);
});

test("claims cannot supply membership or substitute another company", async () => {
  const neverRoute = async ():Promise<never> => {throw Error("No route expected")};
  const claims = { sub: ctx.userId, exp: 2_000_000_000, role: "admin", tier: "enterprise" };
  expect(await resolveTenant(env.AUTH_DB, claims, neverRoute)).toEqual({ status: 401 });
  expect(await resolveTenant(env.AUTH_DB, { ...claims, orgId: "unknown" }, neverRoute))
    .toEqual({ status: 403 });
});
