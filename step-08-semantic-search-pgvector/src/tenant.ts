import type { Route } from "./db/router";
import { z } from "zod";

const id = z.string().regex(/^[^\s:]+$/);
const claimsSchema = z.object({
  sub: id,
  orgId: id,
  exp: z.number().int().positive(),
});

export type TenantContext = Readonly<
  Route & {
    orgId: string;
    userId: string;
    role: "admin" | "member";
  }
>;

// Call only from requireMcpAuth after signature, audience and expiry checks.
export async function resolveTenant(
  db: D1Database,
  verifiedClaims: unknown,
  routeFor: (orgId: string) => Promise<Route>,
) {
  const parsed = claimsSchema.safeParse(verifiedClaims);
  if (!parsed.success) return { status: 401 } as const;
  const { sub: userId, orgId } = parsed.data;
  const role = await db
    .prepare("SELECT role FROM member WHERE organizationId=? AND userId=?")
    .bind(orgId, userId)
    .first<string>("role");
  if (role !== "admin" && role !== "member") return { status: 403 } as const;

  const route = await routeFor(orgId).catch(() => null);
  if (!route) return { status: 503 } as const;
  const tenant: TenantContext = Object.freeze({
    orgId,
    userId,
    role,
    ...route,
  });
  return { status: 200, tenant } as const;
}

export function tenantKey(ctx: TenantContext, ...parts: string[]) {
  return [
    "org",
    id.parse(ctx.orgId),
    ...parts.map((part) => id.parse(part)),
  ].join(":");
}

export function tenantObjectName(ctx: TenantContext) {
  return tenantKey(ctx, "user", ctx.userId);
}

// Carry identity for reauthorization, never a snapshot of permissions.
export const tenantEnvelopeSchema = z.strictObject({
  orgId: id,
  userId: id,
  requestId: z.string().trim().min(1),
});
export type TenantEnvelope = z.infer<typeof tenantEnvelopeSchema>;
