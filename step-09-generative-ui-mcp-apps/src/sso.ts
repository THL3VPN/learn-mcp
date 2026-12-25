import { sso } from "@better-auth/sso";
import { APIError } from "better-auth/api";
import { z } from "zod";

const config = z.strictObject({
  orgId: z.string().regex(/^[^\s:]+$/),
  domain: z.hostname().toLowerCase(),
  issuer: z.url({ protocol: /^https$/ }),
  clientId: z.string().min(1),
  clientSecret: z.string().min(1),
});

export function companySSO(db: D1Database, raw: string) {
  const parsed = config.safeParse(JSON.parse(raw));
  if (!parsed.success) throw new Error("Invalid company SSO configuration");
  const { orgId, domain, issuer, clientId, clientSecret } = parsed.data;
  const providerId = "stockroom-staff";
  const plugin = sso({
    providersLimit: 0,
    defaultSSO: [
      {
        providerId,
        domain,
        oidcConfig: {
          issuer,
          clientId,
          clientSecret,
          pkce: true,
          discoveryEndpoint:
            issuer.replace(/\/$/, "") + "/.well-known/openid-configuration",
          scopes: ["openid", "profile", "email"],
        },
      },
    ],
    trustEmailVerified: true,
    // The built-in provisioner would add a removed user again on the next login.
    organizationProvisioning: { disabled: true },
    provisionUserOnEveryLogin: true,
    async provisionUser({ user, userInfo, provider, token }) {
      if (
        provider.providerId !== providerId ||
        provider.issuer !== issuer ||
        !token?.idToken ||
        userInfo.emailVerified !== true ||
        typeof userInfo.email !== "string" ||
        userInfo.email.toLowerCase() !== user.email.toLowerCase() ||
        !user.email.toLowerCase().endsWith("@" + domain)
      )
        throw new APIError("FORBIDDEN", {
          message: "Verified staff identity required.",
        });
      await db.batch([
        db
          .prepare(
            `INSERT INTO member(id,organizationId,userId,role,createdAt)
          SELECT ?,?,?,'member',?
          WHERE NOT EXISTS(SELECT 1 FROM ssoAdmission WHERE organizationId=? AND userId=?)
          AND NOT EXISTS(SELECT 1 FROM member WHERE organizationId=? AND userId=?)`,
          )
          .bind(
            crypto.randomUUID(),
            orgId,
            user.id,
            new Date().toISOString(),
            orgId,
            user.id,
            orgId,
            user.id,
          ),
        db
          .prepare(
            "INSERT OR IGNORE INTO ssoAdmission(organizationId,userId) VALUES (?,?)",
          )
          .bind(orgId, user.id),
      ]);
      if (
        !(await db
          .prepare("SELECT 1 FROM member WHERE organizationId=? AND userId=?")
          .bind(orgId, user.id)
          .first())
      )
        throw new APIError("FORBIDDEN", {
          message: "Ask the company administrator for a new invitation.",
        });
    },
  });
  return { orgId, plugin, origin: new URL(issuer).origin };
}
