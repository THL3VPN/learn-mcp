import { lookupRoute, tenantTransaction } from "../src/db/router";
import { hashPassword } from "better-auth/crypto";
import { resolveTenant } from "../src/tenant";
import { forTenant } from "../src/db/client";
import { dispatch } from "../src/index";
import { createExecutionContext } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { expect, test } from "vitest";

const sharedRoute = async () => ({tier:"shared",binding:"HYPERDRIVE"} as const);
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
  identity: Omit<Parameters<typeof dispatch>[0], "tier" | "binding"> | Parameters<typeof dispatch>[0] = {
    orgId: "company",
    userId: "alice",
    role: "admin",
  },
) {
  const target = params.name ?? params.uri;
  const response = await dispatch(
    "binding" in identity ? identity : { ...identity, ...await sharedRoute() },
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
test("discovers company tools and identifies writes", async () => {
  const { result } = await rpc("tools/list");
  expect(result.tools.map((t: { name: string }) => t.name).sort()).toEqual([
    "add_policy_document",
    "answer_business_question",
    "compare_designs",
    "create_order",
    "describe_schema",
    "find_products",
    "get_company_settings",
    "get_sales_summary",
    "invite_member",
    "list_company_members",
    "list_my_companies",
    "list_orders",
    "open_order_form",
    "remove_member",
    "search_sales_policy",
    "update_company_settings",
  ]);
  for (const tool of result.tools)
    expect(tool.annotations.readOnlyHint).toBe(!["add_policy_document","create_order","update_company_settings","invite_member","remove_member"].includes(tool.name));
  expect(result.tools.find((t: { name: string }) => t.name === "add_policy_document").annotations)
    .toMatchObject({ destructiveHint: true, idempotentHint: true, readOnlyHint: false });
  expect(result.tools.find((t: { name: string }) => t.name === "create_order").annotations)
    .toMatchObject({ destructiveHint: false, idempotentHint: false });
  for (const [name, file] of [
    ["list_orders", "orders"],
    ["get_sales_summary", "sales"],
    ["open_order_form", "order-form"],
  ]) {
    const tool = result.tools.find((tool: { name: string }) => tool.name === name);
    expect(tool._meta.ui.resourceUri).toBe(`ui://stockroom/${file}.html`);
    expect(tool.annotations.readOnlyHint).toBe(true);
  }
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
  const { result } = await rpc("tools/call", {
    name: "list_orders", arguments: { ...filters, limit: 1 },
  }, { orgId: "demo", userId: "alice", role: "member" });
  const first = result.structuredContent;
  expect(JSON.parse(result.content[0].text)).toEqual(first);
  expect(new TextEncoder().encode(JSON.stringify(result)).length).toBeLessThanOrEqual(130_000);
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
  const draft = { customerId: "C01", items: [line, { productId: "P02", quantity: 1 }] };
  expect(await sales("open_order_form", draft, identity.orgId)).toEqual(draft);
  expect(await counts()).toEqual(before);
  for (const [customerId, productId, reason] of [
    ["missing", "P02", "Customer not found"], ["C01", "missing", "Product not found"],
  ]) {
    const { result } = await rpc("tools/call", {
      name: "create_order", arguments: { customerId, items: [line, { productId, quantity: 1 }] },
    }, identity);
    expect(result.isError).toBe(true);
    expect(result._meta.orderRejected).toBe(true);
    expect(result.content[0].text).toContain(reason);
    expect(await counts()).toEqual(before);
  }
  const order = await sales("create_order", draft, identity.orgId);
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

const preferences = {
  currency: "USD",
  fiscalYearStart: 7,
  salesThreshold: 123.45,
};
const admin = { orgId: "north", userId: "manager", role: "admin" } as const;
async function companyCall(
  name: string,
  args: object = {},
  identity: Parameters<typeof rpc>[2] = admin,
) {
  const message = await rpc("tools/call", { name, arguments: args }, identity);
  expect(message.error).toBeUndefined();
  return message.result;
}

test("members cannot change settings, invite or remove people", async () => {
  for (const [name, args] of [
    ["update_company_settings", preferences],
    ["invite_member", { email: "person@example.org" }],
    ["remove_member", { email: "person@example.org", confirm: true }],
  ] as const) {
    const result = await companyCall(name, args, { ...admin, role: "member" });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("403");
  }
});

integration(
  "settings cache is scoped, cleared on update and repopulated from Neon",
  async () => {
    const south = { ...admin, orgId: "south" };
    const save = await companyCall("update_company_settings", preferences);
    expect(save.structuredContent).toEqual({
      settings: preferences,
      cacheCleared: true,
    });
    const read = await companyCall(
      "get_company_settings",
      {},
      { ...admin, role: "member" },
    );
    expect(read.structuredContent.settings).toEqual(preferences);
    expect(await env.SETTINGS.get("org:north:settings", "json")).toEqual(
      preferences,
    );
    expect(
      (await companyCall("get_company_settings", {}, south)).structuredContent
        .settings,
    ).toBeNull();
    const changed = { ...preferences, currency: "EUR" };
    await companyCall("update_company_settings", changed);
    expect(await env.SETTINGS.get("org:north:settings")).toBeNull();
    expect(
      (await companyCall("get_company_settings")).structuredContent.settings,
    ).toEqual(changed);
  },
);

test("verified invitation, reconnect instructions and tenant-only removal", async () => {
  const db = env.AUTH_DB;
  for (const id of ["north", "south"]) {
    await db.exec(
      `INSERT INTO organization VALUES ('${id}','${id}','${id}',NULL,0,NULL);`,
    );
  }
  const password = crypto.randomUUID();
  const hash = await hashPassword(password);
  for (const id of ["manager", "guest"]) {
    await db.exec(
      `INSERT INTO user VALUES ('${id}','${id}','${id}@example.org',1,NULL,0,0);`,
    );
    await db
      .prepare(
        "INSERT INTO account(id,accountId,userId,providerId,password,createdAt,updatedAt) VALUES (?,?,?,'credential',?,0,0)",
      )
      .bind(id, id, id, hash)
      .run();
  }
  await db.exec(
    "INSERT INTO member VALUES ('m1','north','manager','admin',0),('m2','south','guest','member',0);",
  );
  const email = "guest@example.org";
  expect(
    (await companyCall("remove_member", { email, confirm: true })).isError,
  ).toBe(true);
  const invite = await companyCall("invite_member", { email });
  expect(invite.isError, JSON.stringify(invite.content)).toBeFalsy();
  const link = new URL(invite.structuredContent.invitationUrl);
  const invitationId = link.hash.slice(1);
  const preview = await exports.default.fetch(
    link.origin + "/api/auth/organization/get-invitation?id=" + invitationId,
  );
  expect(preview.ok).toBe(false);
  expect(
    (await exports.default.fetch(link.origin + link.pathname)).status,
  ).toBe(200);
  const send = (path: string, data: object, cookie = "") =>
    exports.default.fetch(link.origin + "/api/auth/" + path, {
      method: "POST",
      headers: {
        Origin: link.origin,
        Cookie: cookie,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(data),
    });
  const login = async (address: string) => {
    const response = await send("sign-in/email", { email: address, password });
    expect(response.status).toBe(200);
    return response.headers
      .getSetCookie()
      .map((c) => c.split(";")[0])
      .join("; ");
  };
  const accept = (cookie: string) =>
    send("organization/accept-invitation", { invitationId }, cookie);
  expect((await accept("")).ok).toBe(false);
  expect((await accept(await login("manager@example.org"))).status).toBe(403);
  await db.exec("UPDATE user SET emailVerified=0 WHERE id='guest'");
  expect((await accept(await login(email))).status).toBe(403);
  await db.exec("UPDATE user SET emailVerified=1 WHERE id='guest'");
  const signedIn = await login(email);
  const details = await exports.default.fetch(
    link.origin + "/api/auth/organization/get-invitation?id=" + invitationId,
    { headers: { Cookie: signedIn } },
  );
  expect(await details.json()).toMatchObject({
    organizationName: "north",
    email,
  });
  const accepted = await accept(signedIn);
  expect(accepted.status, await accepted.text()).toBe(200);
  expect((await accept(signedIn)).ok).toBe(false);
  const claims = { sub: "guest", orgId: "north", exp: 2000000000 };
  const before = await resolveTenant(db, claims, sharedRoute);
  if (before.status !== 200) throw Error("Missing new membership");
  const list = (await companyCall("list_my_companies", {}, before.tenant))
    .structuredContent;
  expect(list.message).toMatch(/reconnect/i);
  expect(list.companies.filter((c: { current: boolean }) => c.current)).toEqual(
    [{ name: "north", role: "member", current: true }],
  );
  expect(
    (await companyCall("remove_member", { email })).structuredContent.removed,
  ).toBe(false);
  expect(
    (await companyCall("remove_member", { email, confirm: true }))
      .structuredContent.removed,
  ).toBe(true);
  expect((await resolveTenant(db, claims, sharedRoute)).status).toBe(403);
  expect((await resolveTenant(db, { ...claims, orgId: "south" }, sharedRoute)).status).toBe(
    200,
  );
}, 30000);

integration("the settings tool writes only through the registry-selected binding", async () => {
  for (const orgId of ["enterprise", "other"]) {
    const identity = { ...admin, orgId, ...await lookupRoute(env, orgId) };
    const currency = orgId === "enterprise" ? "EUR" : "GBP";
    const saved = await companyCall("update_company_settings", { ...preferences, currency }, identity);
    expect(saved.structuredContent.settings.currency).toBe(currency);
    const row = await tenantTransaction(env, identity)(async client =>
      (await client.query("SELECT current_database() AS db,currency FROM company_settings WHERE org_id=$1", [orgId])).rows[0]);
    expect(row).toEqual({ db: orgId === "enterprise" ? "dedicated" : "postgres", currency });
  }
});

integration("semantic search returns cited matches and abstains on unrelated questions",async()=>{
  const match=await sales("search_sales_policy",{question:"Opened products cannot be returned."});
  expect(match.passages[0]).toMatchObject({document:"sales-policy.md",line:4,similarity:expect.closeTo(1)});
  expect(await sales("search_sales_policy",{question:"Employee healthcare coverage"})).toMatchObject({abstained:true,passages:[]});
  const catalog=await sales("find_products",{query:"Labels for displaying delivery addresses on outgoing parcels."});
  expect(catalog.products[0]).toMatchObject({product_id:"P07",similarity:expect.closeTo(1)});
  expect(catalog.products).toHaveLength(3);
  const byCode = await sales("find_products", { query: "What is product p07?" });
  expect(byCode.products[0].product_id).toBe("P07");
});

test("policy writes require an administrator and bounded numbered rules", async () => {
  const document_id = "delivery.md";
  const member = await companyCall("add_policy_document", { document_id, content: "1. Delivery." },
    { ...admin, userId: "bob", role: "member" });
  expect(member.isError).toBe(true);
  expect(member.content[0].text).toMatch(/^403 Forbidden.*administrator/);
  for (const content of ["1. First.\n3. Third.", "1. " + "x".repeat(1001),
    Array.from({ length: 33 }, (_, i) => (i + 1) + ". Rule").join("\n")]) {
    const reply = await companyCall("add_policy_document", { document_id, content });
    expect(reply.isError).toBe(true);
    expect(reply.content[0].text).toMatch(/numbered|too large/);
  }
  const tooLarge = await rpc("tools/call", {
    name: "add_policy_document", arguments: { document_id, content: "1. " + "x".repeat(12000) },
  });
  expect(JSON.stringify(tooLarge)).toMatch(/too large/i);
});

integration("Alice replaces South Retail rules atomically and Bob cannot change them", async () => {
  const alice = { orgId: "enterprise", userId: "alice", role: "admin" as const, ...await lookupRoute(env, "enterprise") };
  const bob = { ...alice, userId: "bob", role: "member" as const };
  const north = { ...admin, orgId: "demo", ...await lookupRoute(env, "demo") };
  const document_id = "delivery-test.md";
  const add = (identity: typeof alice | typeof bob | typeof north, content: string) =>
    companyCall("add_policy_document", { document_id, content }, identity);
  const read = (identity: typeof alice | typeof bob | typeof north) =>
    tenantTransaction(env, identity)(async client => (await client.query(
      "SELECT line, content FROM policy_passages WHERE document_id=$1 ORDER BY line", [document_id],
    )).rows);
  await add(north, "1. North dispatch.");
  expect((await add(alice, "1. Dispatch on Monday.\n2. Collect on Tuesday.")).structuredContent)
    .toEqual({ document_id, passages: 2 });
  expect((await add(alice, "1. Dispatch on Friday.")).structuredContent).toEqual({ document_id, passages: 1 });
  expect((await add(bob, "1. Dispatch on Sunday.")).isError).toBe(true);
  expect((await add(alice, "1. Invalid\u0000rule.")).isError).toBe(true);
  expect(await read(bob)).toEqual([{ line: 1, content: "Dispatch on Friday." }]);
  expect(await read(north)).toEqual([{ line: 1, content: "North dispatch." }]);
  const found = await companyCall("search_sales_policy", { question: "Dispatch on Friday." }, bob);
  expect(found.structuredContent.passages[0]).toMatchObject({ document: document_id, line: 1, content: "Dispatch on Friday." });
});
