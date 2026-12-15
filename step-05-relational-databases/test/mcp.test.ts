import { dispatch } from "../src/index";
import { createExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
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

const questions = [
  "monthly_revenue",
  "top_products",
  "best_customers",
  "sales_by_category",
  "sales_by_city",
  "average_order_value",
  "units_sold",
  "repeat_customers",
  "monthly_order_count",
  "largest_orders",
];
test("discovers only read-only sales and membership tools", async () => {
  const { result } = await rpc("tools/list");
  expect(result.tools.map((t: { name: string }) => t.name).sort()).toEqual([
    "answer_business_question",
    "compare_designs",
    "describe_schema",
    "list_company_members",
  ]);
  for (const tool of result.tools)
    expect(tool.annotations.readOnlyHint).toBe(true);
  expect(
    result.tools.find(
      (t: { name: string }) => t.name === "answer_business_question",
    ).inputSchema.properties.question.enum,
  ).toEqual(questions);
});
for (const [name, args] of [
  ["answer_business_question", { question: "SELECT 1" }],
  ["answer_business_question", { question: "top_products", orgId: "demo" }],
  ["describe_schema", { userId: "alice" }],
  ["compare_designs", { sql: "SELECT 1" }],
] as const)
  test(`rejects unexpected input for ${name} ${JSON.stringify(args)}`, async () => {
    const message = await rpc("tools/call", { name, arguments: args });
    expect(message.error || message.result?.isError).toBeTruthy();
    expect(JSON.stringify(message)).not.toContain("Sales unavailable");
  });
async function sales(name: string, args = {}, orgId = "demo") {
  const { result, error } = await rpc(
    "tools/call",
    { name, arguments: args },
    { orgId, userId: "alice", role: "member" },
  );
  expect(error).toBeUndefined();
  expect(result.isError, JSON.stringify(result.content)).toBeFalsy();
  return result.structuredContent;
}
const integration = test.runIf(
  env.DATABASE_URL?.startsWith("postgresql://postgres:"),
);
integration(
  "schema includes company-specific presence and composite keys",
  async () => {
    const schema = await sales("describe_schema");
    expect(schema.tables).toHaveLength(6);
    expect(schema.keys).toContainEqual(
      expect.objectContaining({
        relation: "public.orders",
        definition: expect.stringContaining(
          "FOREIGN KEY (org_id, customer_id)",
        ),
      }),
    );
    expect(schema.tables.every((t: { has_rows: boolean }) => t.has_rows)).toBe(
      true,
    );
    expect(
      (await sales("describe_schema", {}, "empty")).tables.every(
        (t: { has_rows: boolean }) => !t.has_rows,
      ),
    ).toBe(true);
  },
);
for (const question of questions)
  integration(question, async () => {
    const { rows } = await sales("answer_business_question", { question });
    expect(rows.length).toBeGreaterThan(0);
    expect(
      (await sales("answer_business_question", { question }, "empty")).rows,
    ).toEqual([]);
    const sum = rows.reduce(
      (acc: number, r: { value: string }) => acc + Number(r.value),
      0,
    );
    if (
      [
        "monthly_revenue",
        "sales_by_city",
        "sales_by_category",
        "best_customers",
      ].includes(question)
    )
      expect(sum).toBe(7369400);
    if (["monthly_order_count", "repeat_customers"].includes(question))
      expect(sum).toBe(491);
    if (question === "average_order_value")
      expect(rows[0].value).toBe((7369400 / 491).toFixed(2));
  });
integration(
  "compares flat and normalized revenue without leaking another company",
  async () => {
    const data = await sales("compare_designs");
    expect(data).toMatchObject({
      packed_lines: 3,
      normalized: "7369400.00",
      difference: "3520.00",
      conflicting_customers: 1,
    });
    expect(data.conflicts).toEqual([
      {
        customer: "C01",
        cities: ["Islamabad", "Lahore"],
        current_city: "Islamabad",
      },
    ]);
    expect(await sales("compare_designs", {}, "empty")).toMatchObject({
      cities: [],
      conflicts: [],
      packed_lines: 0,
      normalized: "0",
    });
  },
);
