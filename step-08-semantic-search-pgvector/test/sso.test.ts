import { env } from "cloudflare:workers";
import { afterEach, expect, test, vi } from "vitest";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { makeAuth } from "../src/auth";

afterEach(() => {
  vi.unstubAllGlobals();
});

test("OIDC staff land as members only in the linked organization", async () => {
  const db = env.AUTH_DB;
  await db.exec(
    "INSERT INTO organization VALUES ('north','North','north',NULL,0,NULL),('south','South','south',NULL,0,NULL);",
  );
  const issuer = "https://login.example.org",
    origin = env.BETTER_AUTH_URL;
  const auth = makeAuth(
    db,
    origin,
    env.BETTER_AUTH_SECRET,
    JSON.stringify({
      orgId: "north",
      domain: "example.org",
      issuer,
      clientId: "test-app",
      clientSecret: "test-secret",
    }),
  );
  const keys = await generateKeyPair("RS256");
  const jwk = await exportJWK(keys.publicKey);
  const idToken = await new SignJWT({
    email: "pat@example.org",
    email_verified: true,
    name: "Pat",
    role: "admin",
    orgId: "south",
  })
    .setProtectedHeader({ alg: "RS256", kid: "test" })
    .setIssuer(issuer)
    .setAudience("test-app")
    .setSubject("pat")
    .setIssuedAt()
    .setExpirationTime("5m")
    .sign(keys.privateKey);
  const clientId = "https://claude.ai/oauth/mcp-oauth-client-metadata";
  const redirect = "https://claude.ai/api/mcp/auth_callback";
  vi.stubGlobal("fetch", async (input: Request | string | URL) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url === clientId)
      return Response.json({
        client_id: clientId,
        client_name: "Test",
        redirect_uris: [redirect],
        token_endpoint_auth_method: "none",
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
      });
    if (url === issuer + "/.well-known/openid-configuration")
      return Response.json({
        issuer,
        authorization_endpoint: issuer + "/authorize",
        token_endpoint: issuer + "/token",
        jwks_uri: issuer + "/keys",
        token_endpoint_auth_methods_supported: ["client_secret_basic"],
      });
    if (url === issuer + "/token")
      return Response.json({
        access_token: "fixture",
        id_token: idToken,
        token_type: "Bearer",
        expires_in: 300,
      });
    if (url === issuer + "/keys")
      return Response.json({
        keys: [{ ...jwk, kid: "test", alg: "RS256", use: "sig" }],
      });
    throw Error("Unexpected test URL");
  });
  const cookies = (r: Response) =>
    r.headers
      .getSetCookie()
      .map((c) => c.split(";")[0])
      .join("; ");
  async function login(oauth_query?: string) {
    const start = await auth.handler(
      new Request(origin + "/api/auth/sign-in/sso", {
        method: "POST",
        headers: { Origin: origin, "Content-Type": "application/json" },
        body: JSON.stringify({
          providerId: "stockroom-staff",
          callbackURL: "/company",
          oauth_query,
        }),
      }),
    );
    const body = await start.json<{ url: string }>();
    expect(start.status, JSON.stringify(body)).toBe(200);
    const url = new URL(body.url);
    expect(url.origin).toBe(issuer);
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    const callback = new URL(url.searchParams.get("redirect_uri")!);
    callback.searchParams.set("code", "fixture");
    callback.searchParams.set("state", url.searchParams.get("state")!);
    return auth.handler(
      new Request(callback, {
        headers: { Cookie: cookies(start), Accept: "text/html" },
      }),
    );
  }
  const query = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirect,
    response_type: "code",
    code_challenge: "x".repeat(43),
    code_challenge_method: "S256",
    resource: origin + "/mcp",
    state: crypto.randomUUID(),
    scope: "openid offline_access",
  });
  const initial = await auth.handler(
    new Request(origin + "/api/auth/oauth2/authorize?" + query, {
      headers: { Accept: "application/json" },
    }),
  );
  const signedLogin = new URL(
    (await initial.json<{ url: string }>()).url,
    origin,
  );
  expect(signedLogin.pathname).toBe("/sign-in");
  const result = await login(signedLogin.searchParams.toString());
  expect(result.headers.get("location"), String(result.status)).toContain(
    "/company",
  );
  const company = new URL(result.headers.get("location")!, origin);
  expect(company.searchParams.get("client_id")).toBe(clientId);
  const continuation = await auth.handler(
    new Request(origin + "/api/auth/oauth2/continue", {
      method: "POST",
      headers: {
        Cookie: cookies(result),
        Origin: origin,
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        postLogin: true,
        oauth_query: company.searchParams.toString(),
      }),
    }),
  );
  expect(
    new URL((await continuation.json<{ url: string }>()).url, origin).pathname,
  ).toBe("/consent");
  const session = await auth.api.getSession({
    headers: new Headers({ Cookie: cookies(result) }),
  });
  expect(session?.session.activeOrganizationId).toBe("north");
  const user = session!.user.id;
  const members = async () =>
    (
      await db
        .prepare(
          "SELECT organizationId,role FROM member WHERE userId=? ORDER BY organizationId",
        )
        .bind(user)
        .all()
    ).results;
  expect(await members()).toEqual([
    { organizationId: "north", role: "member" },
  ]);
  await db
    .prepare("INSERT INTO member VALUES ('two','south',?,'admin',0)")
    .bind(user)
    .run();
  const second = await login();
  expect(second.headers.get("location")).toContain("/company");
  expect(await members()).toEqual([
    { organizationId: "north", role: "member" },
    { organizationId: "south", role: "admin" },
  ]);
  await db
    .prepare("DELETE FROM member WHERE userId=? AND organizationId='north'")
    .bind(user)
    .run();
  const removed = await login();
  expect(removed.status).toBe(403);
  expect(await members()).toEqual([{ organizationId: "south", role: "admin" }]);
}, 30000);
