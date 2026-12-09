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

test("discovers the four notes tools and their side effects", async () => {
  const { result } = await rpc("tools/list");
  expect(result.tools.map(({ name }: { name: string }) => name).sort()).toEqual([
    "create_note", "delete_note", "get_note", "list_notes",
  ]);
  expect(result.tools).toEqual(expect.arrayContaining([
    expect.objectContaining({ name: "list_notes", annotations: expect.objectContaining({ readOnlyHint: true }) }),
    expect.objectContaining({ name: "get_note", annotations: expect.objectContaining({ readOnlyHint: true }) }),
    expect.objectContaining({ name: "delete_note", annotations: expect.objectContaining({ destructiveHint: true }) }),
  ]));
}, 20_000);

function call(name: string, args: object = {}) {
  return rpc("tools/call", { name, arguments: args });
}

test("persists notes across requests and paginates their summaries", async () => {
  const { result: first } = await call("create_note", { title: "Delivery", body: "Due Monday." });
  const { result: second } = await call("create_note", { title: "Returns", body: "Check labels." });
  const { id } = first.structuredContent;
  const { result: page } = await call("list_notes", { limit: 1 });
  expect(page.structuredContent.notes).toHaveLength(1);
  expect(page.structuredContent.nextCursor).toEqual(expect.any(String));
  const { result: next } = await call("list_notes", { limit: 1, cursor: page.structuredContent.nextCursor });
  expect([...page.structuredContent.notes, ...next.structuredContent.notes]).toEqual(
    expect.arrayContaining([first.structuredContent, second.structuredContent]),
  );

  const { result: read } = await call("get_note", { id });
  expect(read.structuredContent).toEqual({ id, title: "Delivery", body: "Due Monday." });
  const { result: deleted } = await call("delete_note", { id });
  expect(deleted.structuredContent).toEqual({ id });
  const { result: missing } = await call("get_note", { id });
  expect(missing.isError).toBe(true);
  expect(missing.content[0].text).toContain("list_notes");
});

test.each([
  { name: "create_note", args: { title: " ", body: "Text" }, hint: "Enter a nonblank title" },
  { name: "create_note", args: { title: "Title" }, hint: "Provide the note body as text" },
  { name: "create_note", args: { title: "Title", body: "x".repeat(4001) }, hint: "Shorten the note body" },
  { name: "get_note", args: { id: "wrong" }, hint: "Use the exact note ID from list_notes" },
  { name: "delete_note", args: { id: "wrong" }, hint: "Use the exact note ID from list_notes" },
  { name: "list_notes", args: { limit: 51 }, hint: "Use a whole-number limit from 1 to 50" },
  { name: "list_notes", args: { cursor: "" }, hint: "Use nextCursor from list_notes" },
])("explains how to correct invalid input for $name", async ({ name, args, hint }) => {
  const { result } = await call(name, args);
  expect(result.isError).toBe(true);
  expect(result.content[0].text).toContain(hint);
});

test("returns 404 outside /mcp", async () => {
  const response = await exports.default.fetch("https://worker.test/");
  expect(response.status).toBe(404);
});
