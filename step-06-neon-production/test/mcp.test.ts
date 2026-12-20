import { forTenant } from "../src/db/client";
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
test("discovers create_order as the only write tool", async () => {
  const { result } = await rpc("tools/list");
  expect(result.tools.map((t: { name: string }) => t.name).sort()).toEqual([
    "answer_business_question",
    "compare_designs",
    "create_order",
    "describe_schema",
    "get_sales_summary",
    "list_company_members",
    "list_orders",
  ]);
  for (const tool of result.tools)
    expect(tool.annotations.readOnlyHint).toBe(tool.name !== "create_order");
  expect(result.tools.find((t: { name: string }) => t.name === "create_order").annotations)
    .toMatchObject({ destructiveHint: false, idempotentHint: false });
  expect(
    result.tools.find(
      (t: { name: string }) => t.name === "answer_business_question",
    ).inputSchema.properties.question.enum,
  ).toEqual(questions);
});
for (const [name, args] of [
  ["answer_business_question", { question: "SELECT 1" }],
  ["answer_business_question", { question: "top_products", orgId: "demo" }],
  ["list_orders", { limit: 51 }],
  ["list_orders", { cursor: "e30" }],
  ["list_orders", { startDate: "2025-02-01", endDate: "2025-01-01" }],
  ["list_orders", { orgId: "other" }],
  ["get_sales_summary", { groupBy: "city" }],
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
  env.HYPERDRIVE.user === "stockroom_connector",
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

integration("pages across tied dates without duplicates and keeps full order totals", async () => {
  const filters = { startDate: "2025-12-31", endDate: "2025-12-31" };
  const all = await sales("list_orders", filters);
  expect(all.orders.length).toBeGreaterThan(1);
  const first = await sales("list_orders", { ...filters, limit: 1 });
  expect(first.nextCursor).toBeTruthy();
  const rest = await sales("list_orders", { ...filters, cursor: first.nextCursor });
  expect([...first.orders, ...rest.orders]).toEqual(all.orders);
  expect(rest.nextCursor).toBeNull();
  const match = await sales("list_orders", { productId: "P09", customerId: "C02" });
  expect(match.orders).toEqual([expect.objectContaining({
    orderId: "SO-11001", date: "2025-03-08", total: "1920.00",
  })]);
  expect((await sales("list_orders", { ...filters, productId: "P09" })).orders).toEqual([]);
  expect((await sales("list_orders", {}, "empty")).orders).toEqual([]);
});

for (const [groupBy, question] of [
  ["month", "monthly_revenue"], ["product", "top_products"], ["customer", "best_customers"],
]) {
  integration(`summary by ${groupBy} matches the original report`, async () => {
    const report = await sales("answer_business_question", { question });
    const data = await sales("get_sales_summary", { groupBy, limit: 20 });
    expect(data.truncated).toBe(false);
    expect(data.rows.reduce((sum: number, row: { revenue: string }) =>
      sum + Number(row.revenue), 0)).toBe(7369400);
    for (const [i, row] of report.rows.entries())
      expect(data.rows[i]).toMatchObject({ label: row.label, revenue: row.value });
    const small = await sales("get_sales_summary", { groupBy, limit: 1 });
    expect(small.truncated).toBe(true);
    expect(small.rows).toEqual(data.rows.slice(0, 1));
    expect((await sales("get_sales_summary", { groupBy }, "empty")).rows).toEqual([]);
  });
}

const line = { productId: "P01", quantity: 2 };
for (const items of [[], [{ ...line, quantity: 0 }], [{ ...line, quantity: 1.5 }],
  [{ ...line, unitPrice: 1 }], [line, line], Array(51).fill(line)]) {
  test(`rejects invalid order with ${items.length} lines: ${JSON.stringify(items[0])}`, async () => {
    const message = await rpc("tools/call", {
      name: "create_order", arguments: { customerId: "C01", items },
    });
    expect(message.error || message.result?.isError).toBeTruthy();
    expect(JSON.stringify(message)).not.toContain("Could not confirm");
  });
}

integration("order writes roll back missing lines and snapshot catalog prices", async () => {
  const identity = { orgId: "other", userId: "alice", role: "member" } as const;
  const counts = () => forTenant({ url: env.HYPERDRIVE.connectionString, orgId: identity.orgId }, async client =>
    (await client.query(`SELECT
      (SELECT count(*) FROM public.orders WHERE org_id=$1) AS headers,
      (SELECT count(*) FROM public.order_items WHERE org_id=$1) AS lines`,
      [identity.orgId])).rows[0]);
  const before = await counts();
  for (const [customerId, productId, reason] of [
    ["missing", "P02", "Customer not found"], ["C01", "missing", "Product not found"],
  ]) {
    const { result } = await rpc("tools/call", {
      name: "create_order", arguments: { customerId, items: [line, { productId, quantity: 1 }] },
    }, identity);
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain(reason);
    expect(await counts()).toEqual(before);
  }
  const order = await sales("create_order", {
    customerId: "C01", items: [line, { productId: "P02", quantity: 1 }],
  }, identity.orgId);
  expect(order).toMatchObject({ lineCount: 2, total: "3220.00", currency: "PKR" });
  await forTenant({ url: env.HYPERDRIVE.connectionString, orgId: identity.orgId }, async client => {
    const saved = await client.query(`SELECT i.product_id, i.quantity, i.unit_price
      FROM public.orders o JOIN public.order_items i USING(org_id,order_id)
      WHERE o.org_id=$1 AND o.order_id=$2 AND o.customer_id='C01' ORDER BY i.line_no`,
      [identity.orgId, order.orderId]);
    expect(saved.rows).toEqual([
      { product_id: "P01", quantity: 2, unit_price: "1450.00" },
      { product_id: "P02", quantity: 1, unit_price: "320.00" },
    ]);
  });
});

integration("matrix: order lookup failures conceal other companies' records", async () => {
  const attempt = async (orgId: string, customerId: string, productId: string) => {
    const { result } = await rpc("tools/call", {
      name: "create_order", arguments: { customerId, items: [{ productId, quantity: 1 }] },
    }, { orgId, userId: "alice", role: "member" });
    expect(result.isError).toBe(true);
    return result.content[0].text;
  };
  const absent = await attempt("empty", "absent", "P01");
  expect(absent).toContain("Customer not found");
  expect(await attempt("empty", "C01", "P01")).toBe(absent);
  await forTenant({ orgId: "demo", url: env.HYPERDRIVE.connectionString }, client =>
    client.query(`INSERT INTO public.products (org_id,product_id,product_name,category_id,current_price)
      SELECT org_id, 'demo-only', 'Fixture', category_id, 1 FROM public.products
      WHERE org_id=$1 LIMIT 1`, ["demo"]));
  const missingProduct = await attempt("other", "C01", "absent");
  expect(missingProduct).toContain("Product not found");
  expect(await attempt("other", "C01", "demo-only")).toBe(missingProduct);
});

test("matrix: D1 membership listing is confined to the verified organization", async () => {
  for (const key of ["alpha", "beta"]) {
    await env.AUTH_DB.exec(`INSERT INTO organization VALUES ('${key}','${key}','${key}',NULL,0,NULL);`);
    await env.AUTH_DB.exec(`INSERT INTO user VALUES ('${key}','${key}','${key}@example.org',1,NULL,0,0);`);
    await env.AUTH_DB.exec(`INSERT INTO member VALUES ('${key}','${key}','${key}','admin',0);`);
  }
  const { result } = await rpc("tools/call", { name: "list_company_members", arguments: {} },
    { orgId: "alpha", userId: "alpha", role: "admin" });
  expect(result.structuredContent.members).toEqual([{ name: "alpha", role: "admin" }]);
});

integration("text-only clients can page through orders and read full summaries", async () => {
  async function read(name: string, args: object) {
    const { result } = await rpc("tools/call", { name, arguments: args },
      { orgId: "demo", userId: "alice", role: "member" });
    const data = JSON.parse(result.content[0].text);
    expect(data).toEqual(result.structuredContent);
    return data;
  }
  const first = await read("list_orders", { limit: 5 });
  expect(first.nextCursor).toBeTruthy();
  const second = await read("list_orders", { limit: 5, cursor: first.nextCursor });
  const orders = [...first.orders, ...second.orders];
  expect(new Set(orders.map(order => order.orderId)).size).toBe(10);
  expect(orders.every(order => order.date.startsWith("2025-"))).toBe(true);
  expect((await read("list_orders", { startDate: "2026-01-01" })).orders).toEqual([]);
  expect((await read("get_sales_summary", { groupBy: "month" })).rows).toHaveLength(12);
  expect((await read("answer_business_question", { question: "monthly_order_count" })).rows).toHaveLength(12);
});
