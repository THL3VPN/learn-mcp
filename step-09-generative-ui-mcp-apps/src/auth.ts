import { companySSO } from "./sso";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { adminAc, memberAc } from "better-auth/plugins/organization/access";
import { betterAuth } from "better-auth";
import { jwt, organization } from "better-auth/plugins";
import { mcp } from "@better-auth/mcp";
import { cimd } from "@better-auth/cimd";

// Limit open fallback registration to the same hosted clients as CIMD.
function supportedCallback(uri: string) {
  return (
    uri === "https://claude.ai/api/mcp/auth_callback" ||
    uri === "https://chatgpt.com/connector_platform_oauth_redirect" ||
    /^https:\/\/chatgpt\.com\/connector\/oauth\/[\w-]+$/.test(uri)
  );
}

export async function metadata(input: RequestInfo | URL, init?: RequestInit) {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (
    url.href !== "https://chatgpt.com/oauth/jwks.json" &&
    !/^https:\/\/(claude\.ai\/oauth\/mcp-oauth-client-metadata|chatgpt\.com\/oauth\/([\w-]+\/)?client\.json)$/.test(
      url.href,
    )
  )
    throw new Error("Unknown connector");
  // Forward cache validators, never credentials or an incoming request body.
  const source = new Headers(
    init?.headers ?? (input instanceof Request ? input.headers : undefined),
  );
  const headers = new Headers({ Accept: "application/json" });
  for (const key of ["If-None-Match", "If-Modified-Since"]) {
    const value = source.get(key);
    if (value) headers.set(key, value);
  }
  const response = await fetch(url, {
    headers,
    signal: init?.signal,
    redirect: "manual",
  });
  if ([301, 302, 303, 307, 308].includes(response.status))
    throw new Error("Unexpected redirect");
  return response;
}

export function makeAuth(
  database: D1Database,
  origin: string,
  secret: string,
  oidc?: string,
) {
  if (!secret || secret.length < 32)
    throw new Error("Missing or insufficient BETTER_AUTH_SECRET");
  const staff = oidc ? companySSO(database, oidc) : undefined;
  return betterAuth({
    trustedOrigins: staff ? [staff.origin] : [],
    account: { accountLinking: { enabled: false } },
    database,
    baseURL: origin,
    secret,
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path !== "/oauth2/register") return;
        const callbacks: unknown = ctx.body?.redirect_uris;
        if (
          !Array.isArray(callbacks) ||
          !callbacks.length ||
          !callbacks.every(
            (uri) => typeof uri === "string" && supportedCallback(uri),
          )
        )
          throw new APIError("BAD_REQUEST", {
            error: "invalid_redirect_uri",
            message: "Unsupported connector callback",
          });
      }),
    },
    databaseHooks: {
      session: {
        create: {
          before: async (session, ctx) => {
            const { userId } = session;
            if (staff && ctx?.path.startsWith("/sso/callback"))
              return {
                data: { ...session, activeOrganizationId: staff.orgId },
              };
            const id = "personal-" + userId;
            if (
              await database
                .prepare("SELECT id FROM organization WHERE id=? UNION ALL SELECT id FROM member WHERE userId=? LIMIT 1")
                .bind(id, userId)
                .first()
            )
              return;
            await database.batch([
              database
                .prepare(
                  "INSERT OR IGNORE INTO organization(id,name,slug,createdAt) VALUES (?, ?, ?, ?)",
                )
                .bind(id, "Personal company", id, new Date().toISOString()),
              database
                .prepare(
                  "INSERT OR IGNORE INTO member(id,organizationId,userId,role,createdAt) VALUES (?,?,?,?,?)",
                )
                .bind(id, id, userId, "admin", new Date().toISOString()),
            ]);
          },
        },
      },
    },
    emailAndPassword: { enabled: true, disableSignUp: true },
    plugins: [
      organization({
        creatorRole: "admin",
        requireEmailVerificationOnInvitation: true,
        roles: { admin: adminAc, member: memberAc },
        allowUserToCreateOrganization: false,
      }),
      ...(staff ? [staff.plugin] : []),
      jwt(),
      mcp({
        resource: origin + "/mcp",
        loginPage: "/sign-in",
        consentPage: "/consent",
        allowDynamicClientRegistration: true,
        allowUnauthenticatedClientRegistration: true,
        clientRegistrationRequirePKCE: true,
        validateRedirectUri: (uri, registered, matched) =>
          matched && registered.includes(uri) && supportedCallback(uri),
        accessTokenExpiresIn: 600,
        postLogin: {
          page: "/company",
          shouldRedirect: ({ session, isContinuation }) =>
            !isContinuation || !session.activeOrganizationId,
          consentReferenceId: ({ session }) => {
            if (typeof session.activeOrganizationId !== "string")
              throw new Error("Choose a company");
            return session.activeOrganizationId;
          },
        },
        customAccessTokenClaims: ({ referenceId }) => ({ orgId: referenceId }),
      }),
      cimd({
        metadataProfile: "mcp-2026-07-28",
        fetchClientMetadataResource: metadata,
      }),
    ],
  });
}
