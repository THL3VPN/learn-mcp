import { env, exports } from "cloudflare:workers";
import { expect, test, vi } from "vitest";
import { makeAuth, metadata } from "../src/auth";

test("OAuth discovery and challenges", async () => {
  const origin = env.BETTER_AUTH_URL;
  for (const path of [
    "/.well-known/oauth-protected-resource/mcp",
    "/.well-known/oauth-authorization-server/api/auth",
    "/.well-known/oauth-authorization-server",
  ]) {
    const res = await exports.default.fetch(origin + path);
    const body = await res.text();
    expect(res.status, body).toBe(200);
    const info = JSON.parse(body);
    if (path.includes("protected-resource")) {
      expect(info.resource).toBe(origin + "/mcp");
      expect(info.authorization_servers).toContain(origin + "/api/auth");
    } else {
      expect(info.issuer).toBe(origin + "/api/auth");
      expect(info.client_id_metadata_document_supported).toBe(true);
      expect(info.token_endpoint_auth_methods_supported).toContain("none");
      expect(info.code_challenge_methods_supported).toContain("S256");
      expect(info.registration_endpoint).toBe(
        origin + "/api/auth/oauth2/register",
      );
    }
  }
  for (const authorization of [undefined, "Bearer invalid"]) {
    const response = await exports.default.fetch(origin + "/mcp", {
      method: "POST",
      headers: authorization ? { authorization } : {},
    });
    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toContain(
      'resource_metadata="' +
        origin +
        '/.well-known/oauth-protected-resource/mcp"',
    );
  }
});
test.each([301, 302, 303, 307, 308, 304])("CIMD HTTP %i", async (status) => {
  const fetcher = vi.fn(
    async (_url: URL, _init: RequestInit) =>
      new Response(null, {
        status,
        headers: status === 304 ? {} : { Location: "https://example.com/next" },
      }),
  );
  vi.stubGlobal("fetch", fetcher);
  try {
    const response = metadata("https://chatgpt.com/oauth/client.json", {
      redirect: "follow",
      headers: {
        "If-None-Match": '"v1"',
        Authorization: "Bearer test",
        Cookie: "example=1",
      },
    });
    if (status === 304) expect((await response).status).toBe(304);
    else await expect(response).rejects.toThrow("redirect");
    expect(fetcher).toHaveBeenCalledTimes(1);
    const options = fetcher.mock.calls[0][1];
    expect(options.redirect).toBe("manual");
    const headers = new Headers(options.headers);
    expect(headers.get("if-none-match")).toBe('"v1"');
    expect(headers.has("authorization")).toBe(false);
    expect(headers.has("cookie")).toBe(false);
  } finally {
    vi.unstubAllGlobals();
  }
});

test("rejects signed tokens with unusable identities, expiry or audience", async () => {
  const origin = env.BETTER_AUTH_URL;
  const auth = makeAuth(env.AUTH_DB, origin, env.BETTER_AUTH_SECRET);
  const payload = {
    iss: origin + "/api/auth",
    aud: origin + "/mcp",
    azp: "test-client",
    sub: "alice",
    orgId: "acme",
    exp: Math.floor(Date.now() / 1000) + 300,
  };
  for (const invalid of [
    { sub: "" },
    { orgId: undefined },
    { orgId: " " },
    { exp: 1 },
    { iss: "https://example.com" },
    { azp: undefined },
    { aud: origin + "/elsewhere" },
  ]) {
    const { token } = await auth.api.signJWT({
      body: { payload: { ...payload, ...invalid } },
    });
    const response = await exports.default.fetch(origin + "/mcp", {
      method: "POST",
      headers: { Authorization: "Bearer " + token },
    });
    expect(response.status).toBe(401);
    expect(response.headers.get("WWW-Authenticate")).toContain(
      origin + "/.well-known/oauth-protected-resource/mcp",
    );
  }
});

test("allows Claude's extensionless metadata URL and rejects unrelated URLs", async () => {
  const url = "https://claude.ai/oauth/mcp-oauth-client-metadata";
  const mock = vi.fn(async () => Response.json({ client_id: url }));
  vi.stubGlobal("fetch", mock);
  try {
    expect((await metadata(new URL(url))).status).toBe(200);
    for (const other of [
      url + "?redirect=1",
      url + ".json",
      "https://claude.ai/other.json",
      url.replace("claude.ai", "claude.ai.example.org"),
    ]) {
      await expect(metadata(other)).rejects.toThrow("Unknown connector");
    }
    expect(mock).toHaveBeenCalledTimes(1);
  } finally {
    vi.unstubAllGlobals();
  }
});

test.each(["POST", "OPTIONS"])(
  "MCP blocks untrusted browser origins on %s",
  async (method) => {
    for (const origin of [
      "null",
      "https://example.com",
      env.BETTER_AUTH_URL + ".example.com",
    ]) {
      const response = await exports.default.fetch(
        env.BETTER_AUTH_URL + "/mcp",
        { method, headers: { Origin: origin } },
      );
      expect(response.status).toBe(403);
      expect(response.headers.has("Access-Control-Allow-Origin")).toBe(false);
    }
  },
);
test("short auth secrets fail closed", () => {
  expect(() =>
    makeAuth(env.AUTH_DB, env.BETTER_AUTH_URL, "replace-me"),
  ).toThrow("BETTER_AUTH_SECRET");
});

test("DCR refuses an unrelated callback even alongside an allowed one", async () => {
  const origin = env.BETTER_AUTH_URL;
  const response = await exports.default.fetch(
    origin + "/api/auth/oauth2/register",
    {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: origin },
      body: JSON.stringify({
        client_name: "Test",
        redirect_uris: [
          "https://claude.ai/api/mcp/auth_callback",
          "https://example.com/callback",
        ],
        token_endpoint_auth_method: "none",
      }),
    },
  );
  expect(response.status).toBe(400);
  expect(await response.text()).toContain("invalid_redirect_uri");
});
