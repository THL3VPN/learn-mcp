import { exports } from "cloudflare:workers";
import { expect, test } from "vitest";

const endpoint = "https://worker.test/mcp";
const protocolVersion = "2026-07-28";

async function rpc(method: string, params: { name?: string; arguments?: object } = {}) {
  const response = await exports.default.fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      "MCP-Protocol-Version": protocolVersion,
      "Mcp-Method": method,
      ...(params.name ? { "Mcp-Name": params.name } : {}),
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method,
      params: {
        ...params,
        _meta: {
          "io.modelcontextprotocol/protocolVersion": protocolVersion,
          "io.modelcontextprotocol/clientInfo": { name: "workers-tests", version: "0.1.0" },
          "io.modelcontextprotocol/clientCapabilities": {},
        },
      },
    }),
  });
  expect(response.headers.has("Mcp-Session-Id")).toBe(false);
  const body = await response.text();
  expect(response.status, body).toBe(200);
  const message = response.headers.get("content-type")?.includes("text/event-stream")
    ? body.split(/\r?\n/).filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trim()).find(Boolean)
    : body;
  return JSON.parse(message ?? "");
}

test("lists both read-only tools", async () => {
  const { result } = await rpc("tools/list");
  expect(result.tools).toHaveLength(2);
  expect(result.tools).toEqual(expect.arrayContaining(
    ["greet", "get_time"].map((name) => expect.objectContaining({
      name,
      annotations: expect.objectContaining({ readOnlyHint: true }),
    })),
  ));
});

test("isolates 20 concurrent greetings", async () => {
  await Promise.all(Array.from({ length: 20 }, async (_, index) => {
    const name = `Customer ${index}`;
    const { result } = await rpc("tools/call", { name: "greet", arguments: { name } });
    expect(result.structuredContent).toEqual({ greeting: `Hello, ${name}!` });
    expect(result.content).toEqual([{ type: "text", text: `Hello, ${name}!` }]);
  }));
});

test("rejects a blank name", async () => {
  const { result } = await rpc("tools/call", { name: "greet", arguments: { name: " " } });
  expect(result.isError).toBe(true);
});

test.each([{}, { timezone: "Asia/Karachi" }])("returns the current time for %j", async (args) => {
  const before = Date.now();
  const { result } = await rpc("tools/call", { name: "get_time", arguments: args });
  const utc = Date.parse(result.structuredContent.utc);
  expect(utc).toBeGreaterThanOrEqual(before);
  expect(utc).toBeLessThanOrEqual(Date.now());
  expect(result.structuredContent.localTime).toEqual(expect.any(String));
});

test("returns a recoverable error for an unknown time zone", async () => {
  const { result } = await rpc("tools/call", {
    name: "get_time",
    arguments: { timezone: "Invalid/Zone" },
  });
  expect(result.isError).toBe(true);
  expect(result.content[0].text).toContain("IANA time zone");
});

test("returns 404 outside /mcp", async () => {
  const response = await exports.default.fetch("https://worker.test/");
  expect(response.status).toBe(404);
});
