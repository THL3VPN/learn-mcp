import { env, exports } from "cloudflare:workers";
import { afterEach, expect, test, vi } from "vitest";
import { hashPassword } from "better-auth/crypto";

afterEach(async () => {
  vi.unstubAllGlobals();
  await env.AUTH_DB.batch([
    env.AUTH_DB.prepare("DELETE FROM organization WHERE id='personal-u'"),
    env.AUTH_DB.prepare("DELETE FROM user WHERE id='u'"),
  ]);
});
// The authenticated MCP request now reads the Neon registry. Run with test:integration.
test.runIf(env.HYPERDRIVE.user === "stockroom_connector").each(["Claude", "ChatGPT", "DCR"])(
  "%s, PKCE, login, company, consent and authenticated MCP",
  async (method) => {
    const origin = env.BETTER_AUTH_URL,
      resource = origin + "/mcp",
      redirect_uri =
        method === "Claude"
          ? "https://claude.ai/api/mcp/auth_callback"
          : method === "ChatGPT"
            ? "https://chatgpt.com/connector_platform_oauth_redirect"
            : "https://claude.ai/api/mcp/auth_callback";
    const cookies = new Map<string, string>();
    async function send(path: string, data?: object, form = false) {
      const res = await exports.default.fetch(origin + "/api/auth/" + path, {
        method: data ? "POST" : "GET",
        headers: {
          Accept: "application/json",
          Origin: origin,
          Cookie: [...cookies.values()].join("; "),
          "Content-Type": form
            ? "application/x-www-form-urlencoded"
            : "application/json",
        },
        body: data
          ? form
            ? new URLSearchParams(data as Record<string, string>).toString()
            : JSON.stringify(data)
          : undefined,
        redirect: "manual",
      });
      for (const cookie of res.headers.getSetCookie())
        cookies.set(cookie.split("=")[0], cookie.split(";")[0]);
      const body = await res.text();
      expect(
        res.ok,
        path.split("?")[0] + " " + (res.ok ? "" : body.slice(0, 300)),
      ).toBe(true);
      return JSON.parse(body);
    }
    const now = new Date().toISOString(),
      password = crypto.randomUUID();
    await env.AUTH_DB.prepare(
      "INSERT INTO user(id,name,email,emailVerified,createdAt,updatedAt) VALUES ('u','Test','test@example.com',1,?,?)",
    )
      .bind(now, now)
      .run();
    await env.AUTH_DB.prepare(
      "INSERT INTO account(id,accountId,userId,providerId,password,createdAt,updatedAt) VALUES ('a','u','u','credential',?,?,?)",
    )
      .bind(await hashPassword(password), now, now)
      .run();
    const jwks_uri = "https://chatgpt.com/oauth/jwks.json";
    const keys =
      method === "ChatGPT"
        ? ((await crypto.subtle.generateKey(
            {
              name: "RSASSA-PKCS1-v1_5",
              modulusLength: 2048,
              publicExponent: new Uint8Array([1, 0, 1]),
              hash: "SHA-256",
            },
            true,
            ["sign", "verify"],
          )) as CryptoKeyPair)
        : undefined;
    const registration = {
      client_name: "Test",
      redirect_uris: [redirect_uri],
      token_endpoint_auth_method: keys ? "private_key_jwt" : "none",
      ...(keys ? { jwks_uri, token_endpoint_auth_signing_alg: "RS256" } : {}),
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
    };
    let client_id =
      method === "Claude"
        ? "https://claude.ai/oauth/mcp-oauth-client-metadata"
        : "https://chatgpt.com/oauth/client.json";
    if (method === "DCR") {
      ({ client_id } = await send("oauth2/register", registration));
    } else {
      vi.stubGlobal("fetch", async (url: URL) =>
        keys && String(url) === jwks_uri
          ? Response.json({
              keys: [
                {
                  ...(await crypto.subtle.exportKey("jwk", keys.publicKey)),
                  kid: "test",
                  alg: "RS256",
                  use: "sig",
                },
              ],
            })
          : Response.json({ ...registration, client_id }),
      );
    }
    async function assertion() {
      if (!keys) return {};
      const encode = (o: object) =>
        Buffer.from(JSON.stringify(o)).toString("base64url");
      const iat = Math.floor(Date.now() / 1000);
      const data =
        encode({ alg: "RS256", kid: "test", typ: "JWT" }) +
        "." +
        encode({
          iss: client_id,
          sub: client_id,
          aud: origin + "/api/auth/oauth2/token",
          iat,
          exp: iat + 60,
          jti: crypto.randomUUID(),
        });
      const sig = await crypto.subtle.sign(
        "RSASSA-PKCS1-v1_5",
        keys.privateKey,
        new TextEncoder().encode(data),
      );
      return {
        client_assertion_type:
          "urn:ietf:params:oauth:client-assertion-type:jwt-bearer",
        client_assertion: data + "." + Buffer.from(sig).toString("base64url"),
      };
    }
    const code_verifier = "a".repeat(64);
    const code_challenge = Buffer.from(
      await crypto.subtle.digest(
        "SHA-256",
        new TextEncoder().encode(code_verifier),
      ),
    ).toString("base64url");
    const query = new URLSearchParams({
      client_id,
      redirect_uri,
      response_type: "code",
      code_challenge,
      code_challenge_method: "S256",
      resource,
      state: crypto.randomUUID(),
      scope: "openid offline_access",
    });
    const next = (result: { url: string }) =>
      new URL(result.url, origin).searchParams;
    const mismatched = new URLSearchParams(query);
    mismatched.set("redirect_uri", redirect_uri + "?unexpected=1");
    const rejected = await exports.default.fetch(
      origin + "/api/auth/oauth2/authorize?" + mismatched,
      { redirect: "manual", headers: { Accept: "application/json" } },
    );
    expect(rejected.headers.get("location")).toBeNull();
    const errorURL = new URL((await rejected.json<{ url: string }>()).url);
    expect(errorURL.origin).toBe(origin);
    expect(errorURL.searchParams.get("error")).toBe("invalid_redirect");
    const login = next(await send("oauth2/authorize?" + query));
    const company = next(
      await send("sign-in/email", {
        email: "test@example.com",
        password,
        oauth_query: login.toString(),
      }),
    );
    await send("organization/set-active", { organizationId: "personal-u" });
    const consent = next(
      await send("oauth2/continue", {
        postLogin: true,
        oauth_query: company.toString(),
      }),
    );
    const code = next(
      await send("oauth2/consent", {
        accept: true,
        oauth_query: consent.toString(),
      }),
    ).get("code");
    expect(code).toBeTruthy();
    const tokens = await send(
      "oauth2/token",
      {
        ...(await assertion()),
        grant_type: "authorization_code",
        client_id,
        redirect_uri,
        code,
        code_verifier,
        resource,
      },
      true,
    );
    const probe = async (token: string, args: Record<string, string> = {}) =>
      exports.default.fetch(resource, {
        method: "POST",
        headers: {
          Host: new URL(resource).host,
          Authorization: "Bearer " + token,
          Accept: "application/json, text/event-stream",
          "Content-Type": "application/json",
          "MCP-Protocol-Version": "2026-07-28",
          "Mcp-Method": "tools/call",
          "Mcp-Name": "list_company_members",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: {
            name: "list_company_members",
            arguments: args,
            _meta: {
              "io.modelcontextprotocol/protocolVersion": "2026-07-28",
              "io.modelcontextprotocol/clientInfo": {
                name: "test",
                version: "1",
              },
              "io.modelcontextprotocol/clientCapabilities": {},
            },
          },
        }),
      });
    expect(await (await probe(tokens.access_token)).text()).toContain(
      "Found 1 members",
    );
    await env.AUTH_DB.prepare(
      "UPDATE session SET activeOrganizationId=NULL WHERE userId='u'",
    ).run();
    expect(await (await probe(tokens.access_token)).text()).toContain(
      "Found 1 members",
    );
    const refreshed = await send(
      "oauth2/token",
      {
        ...(await assertion()),
        grant_type: "refresh_token",
        client_id,
        refresh_token: tokens.refresh_token,
        resource,
      },
      true,
    );
    const sameToken = refreshed.access_token;
    expect(await (await probe(sameToken)).text()).toContain("Found 1 members");
    for (const key of ["org_id", "user_id", "orgId", "userId"]) {
      const rejected = await (await probe(sameToken, { [key]: "other" })).text();
      expect(rejected).not.toContain("Found 1 members");
      expect(rejected).toMatch(/invalid|unrecognized|unexpected/i);
    }
    await env.AUTH_DB.prepare(
      "UPDATE member SET role='member' WHERE userId='u' AND organizationId='personal-u'",
    ).run();
    expect(await (await probe(sameToken)).text()).toContain(
      "403 Forbidden",
    );
    await env.AUTH_DB.prepare("DELETE FROM member WHERE userId='u' AND organizationId='personal-u'").run();
    expect((await probe(sameToken)).status).toBe(403);
  },
  30000,
);
