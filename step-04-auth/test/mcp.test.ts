import { dispatch } from "../src/index";
import { createExecutionContext } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { expect, test } from "vitest";

const endpoint = "https://worker.test/mcp";
const protocolVersion = "2026-07-28";

type RpcParams = {
  name?: string;
  arguments?: object;
  uri?: string;
  cursor?: string;
};

async function rpc(
  method: string,
  params: RpcParams = {},
  identity: Parameters<typeof dispatch>[0] = {
    orgId: "company",
    userId: "alice",
    role: "admin",
  },
) {
  const target = params.name ?? params.uri;
  const response = await dispatch(
    identity,
    new Request(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        "MCP-Protocol-Version": protocolVersion,
        "Mcp-Method": method,
        ...(target ? { "Mcp-Name": target } : {}),
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method,
        params: {
          ...params,
          _meta: {
            "io.modelcontextprotocol/protocolVersion": protocolVersion,
            "io.modelcontextprotocol/clientInfo": {
              name: "workers-tests",
              version: "0.1.0",
            },
            "io.modelcontextprotocol/clientCapabilities": {},
          },
        },
      }),
    }),
    createExecutionContext(),
  );
  expect(response.headers.has("Mcp-Session-Id")).toBe(false);
  const body = await response.text();
  expect(response.status, body).toBe(200);
  const message = response.headers
    .get("content-type")
    ?.includes("text/event-stream")
    ? body
        .split(/\r?\n/)
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(5).trim())
        .find(Boolean)
    : body;
  return JSON.parse(message ?? "");
}

test("discovers the four notes tools and their side effects", async () => {
  const { result } = await rpc("tools/list");
  expect(result.tools.map(({ name }: { name: string }) => name).sort()).toEqual(
    [
      "create_note",
      "delete_note",
      "get_note",
      "list_company_members",
      "list_notes",
    ],
  );
  expect(result.tools).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        name: "list_notes",
        annotations: expect.objectContaining({ readOnlyHint: true }),
      }),
      expect.objectContaining({
        name: "get_note",
        annotations: expect.objectContaining({ readOnlyHint: true }),
      }),
      expect.objectContaining({
        name: "delete_note",
        annotations: expect.objectContaining({ destructiveHint: true }),
      }),
    ]),
  );
}, 20_000);

function call(name: string, args: object = {}) {
  return rpc("tools/call", { name, arguments: args });
}

test("persists notes across requests and paginates their summaries", async () => {
  const { result: first } = await call("create_note", {
    title: "Delivery",
    body: "Due Monday.",
  });
  const { result: second } = await call("create_note", {
    title: "Returns",
    body: "Check labels.",
  });
  const { id } = first.structuredContent;
  const { result: page } = await call("list_notes", { limit: 1 });
  expect(page.structuredContent.notes).toHaveLength(1);
  expect(page.structuredContent.nextCursor).toEqual(expect.any(String));
  const { result: next } = await call("list_notes", {
    limit: 1,
    cursor: page.structuredContent.nextCursor,
  });
  expect([
    ...page.structuredContent.notes,
    ...next.structuredContent.notes,
  ]).toEqual(
    expect.arrayContaining([first.structuredContent, second.structuredContent]),
  );

  const { result: read } = await call("get_note", { id });
  expect(read.structuredContent).toEqual({
    id,
    title: "Delivery",
    body: "Due Monday.",
  });
  const { result: deleted } = await call("delete_note", { id });
  expect(deleted.structuredContent).toEqual({ id });
  const { result: missing } = await call("get_note", { id });
  expect(missing.isError).toBe(true);
  expect(missing.content[0].text).toContain("list_notes");
});

test.each([
  {
    name: "create_note",
    args: { title: " ", body: "Text" },
    hint: "Enter a nonblank title",
  },
  {
    name: "create_note",
    args: { title: "Title" },
    hint: "Provide the note body as text",
  },
  {
    name: "create_note",
    args: { title: "Title", body: "x".repeat(4001) },
    hint: "Shorten the note body",
  },
  {
    name: "get_note",
    args: { id: "wrong" },
    hint: "Use the exact note ID from list_notes",
  },
  {
    name: "delete_note",
    args: { id: "wrong" },
    hint: "Use the exact note ID from list_notes",
  },
  {
    name: "list_notes",
    args: { limit: 51 },
    hint: "Use a whole-number limit from 1 to 50",
  },
  {
    name: "list_notes",
    args: { cursor: "" },
    hint: "Use nextCursor from list_notes",
  },
])(
  "explains how to correct invalid input for $name",
  async ({ name, args, hint }) => {
    const { result } = await call(name, args);
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain(hint);
  },
);

test("returns 404 outside /mcp", async () => {
  const response = await exports.default.fetch("https://worker.test/");
  expect(response.status).toBe(404);
});

test("discovers, reads, and removes a note resource", async () => {
  const { result: templates } = await rpc("resources/templates/list");
  expect(templates.resourceTemplates).toEqual([
    expect.objectContaining({ uriTemplate: "note://{id}" }),
  ]);
  const { result: created } = await rpc("tools/call", {
    name: "create_note",
    arguments: { title: "Dock", body: "Call ahead." },
  });
  const { id } = created.structuredContent;
  const uri = `note://${id}`;
  const { result: page } = await rpc("resources/list");
  expect(page.resources).toContainEqual(
    expect.objectContaining({ uri, title: "Dock" }),
  );
  const { result: read } = await rpc("resources/read", { uri });
  expect(read.contents).toEqual([
    { uri, mimeType: "text/plain", text: "Call ahead." },
  ]);
  expect(
    (await rpc("resources/read", { uri: "note://invalid" })).error,
  ).toBeDefined();
  await rpc("tools/call", { name: "delete_note", arguments: { id } });
  expect((await rpc("resources/read", { uri })).error).toBeDefined();
});

test("offers one summary prompt with an optional tag", async () => {
  const { result: listed } = await rpc("prompts/list");
  expect(listed.prompts.map(({ name }: { name: string }) => name)).toEqual([
    "summarize_notes",
  ]);
  const name = "summarize_notes";
  const { result: unfiltered } = await rpc("prompts/get", { name });
  expect(unfiltered.messages[0].content.text).toContain(
    "without a hashtag filter",
  );
  const { result: filtered } = await rpc("prompts/get", {
    name,
    arguments: { tag: "#dock" },
  });
  expect(filtered.messages[0].content.text).toContain("exact hashtag #dock");
});

test("paginates resource listings beyond the first KV page", async () => {
  for (let index = 0; index < 21; index++) {
    await rpc("tools/call", {
      name: "create_note",
      arguments: { title: `Page note ${index}`, body: "Test data." },
    });
  }
  const { result: first } = await rpc("resources/list");
  expect(first.resources).toHaveLength(20);
  expect(first.nextCursor).toEqual(expect.any(String));
  const { result: second } = await rpc("resources/list", {
    cursor: first.nextCursor,
  });
  expect(second.resources.length).toBeGreaterThan(0);
  const firstUris = first.resources.map(({ uri }: { uri: string }) => uri);
  for (const { uri } of second.resources) expect(firstUris).not.toContain(uri);
});

test("personal notes are private even when another caller knows the UUID", async () => {
  const { result } = await call("create_note", {
    title: "Private",
    body: "Alice only",
  });
  const { id } = result.structuredContent;
  expect(
    await env.NOTES.get(`org:company:user:alice:note:${id}`, "json"),
  ).toMatchObject({ id, body: "Alice only" });

  for (const identity of [
    { orgId: "company", userId: "bob", role: "member" },
    { orgId: "company", userId: "carol", role: "admin" },
    { orgId: "second", userId: "alice", role: "admin" },
  ] as const) {
    const listed = await rpc(
      "tools/call",
      { name: "list_notes", arguments: {} },
      identity,
    );
    expect(listed.result.structuredContent.notes).toEqual([]);
    expect(
      (await rpc("resources/list", {}, identity)).result.resources,
    ).toEqual([]);
    for (const name of ["get_note", "delete_note"]) {
      const response = await rpc(
        "tools/call",
        { name, arguments: { id } },
        identity,
      );
      expect(response.result.isError).toBe(true);
      expect(response.result.content[0].text).not.toContain("Alice only");
    }
    expect(
      (await rpc("resources/read", { uri: "note://" + id }, identity)).error,
    ).toBeDefined();
  }
  expect((await call("get_note", { id })).result.structuredContent.body).toBe(
    "Alice only",
  );
});

test("list_company_members returns a clear 403 tool error for a member", async () => {
  const { result } = await rpc(
    "tools/call",
    { name: "list_company_members", arguments: {} },
    { orgId: "company", userId: "bob", role: "member" },
  );
  expect(result.isError).toBe(true);
  expect(result.content[0].text).toMatch(/^403 Forbidden.*administrator/i);
  expect(result.structuredContent).toBeUndefined();
});
