import { env, exports } from "cloudflare:workers";
import { beforeAll, beforeEach, expect, test } from "vitest";
import { hashPassword } from "better-auth/crypto";
import { makeAuth } from "../../src/auth";
import { forTenant } from "../../src/db/client";
import { lookupRoute } from "../../src/db/router";
import { tenantKey } from "../../src/tenant";

const origin = env.BETTER_AUTH_URL;
const a = "isolation-a",
  b = "enterprise";
const auth = makeAuth(env.AUTH_DB, origin, env.BETTER_AUTH_SECRET);
const settings = { currency: "GBP", fiscalYearStart: 5, salesThreshold: 76543 };
const order = {
  customerId: "client-a",
  items: [{ productId: "item-a", quantity: 1 }],
};
const cases = {
  add_policy_document: { document_id: "test.md", content: "1. Test rule." },
  search_sales_policy: { question: "discount" },
  find_products: { query: "labels" },
  describe_schema: {},
  list_company_members: {},
  list_my_companies: {},
  get_company_settings: {},
  update_company_settings: settings,
  invite_member: { email: "new@example.org" },
  remove_member: { email: "bob@example.org", confirm: true },
  list_orders: {},
  open_order_form: {},
  create_order: order,
  get_sales_summary: { groupBy: "customer" },
  answer_business_question: { question: "largest_orders" },
  compare_designs: {},
};
const version = "2026-07-28";
async function sign(sub: string, orgId: string) {
  return (
    await auth.api.signJWT({
      body: {
        payload: {
          iss: origin + "/api/auth",
          aud: origin + "/mcp",
          azp: "test-client",
          sub,
          orgId,
          exp: Math.floor(Date.now() / 1000) + 600,
        },
      },
    })
  ).token;
}
let alice: string, bob: string;
async function rpc(
  token: string,
  method: string,
  params: Record<string, unknown> = {},
  status: number | number[] = 200,
) {
  const name = String(params.name ?? params.uri ?? "");
  const response = await exports.default.fetch(origin + "/mcp", {
    method: "POST",
    headers: {
      Host: new URL(origin).host,
      Authorization: "Bearer " + token,
      Accept: "application/json, text/event-stream",
      "Content-Type": "application/json",
      "MCP-Protocol-Version": version,
      "Mcp-Method": method,
      ...(name ? { "Mcp-Name": name } : {}),
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method,
      params: {
        ...params,
        _meta: {
          "io.modelcontextprotocol/protocolVersion": version,
          "io.modelcontextprotocol/clientInfo": {
            name: "tenant-test",
            version: "1",
          },
          "io.modelcontextprotocol/clientCapabilities": {},
        },
      },
    }),
  });
  const text = await response.text();
  expect(
    Array.isArray(status) ? status : [status],
    method + " " + name,
  ).toContain(response.status);
  if (status === 403) {
    expect(text).toBe("Membership required");
    return;
  }
  return JSON.parse(
    text
      .split(/\r?\n/)
      .find((l) => l.startsWith("data:"))
      ?.slice(5) ?? text,
  );
}
const call = (token: string, name: string, args: object = {}) =>
  rpc(token, "tools/call", { name, arguments: args });
async function read(token: string, name: string, args: object = {}) {
  const msg = await call(token, name, args);
  expect(msg.error, name).toBeUndefined();
  expect(msg.result.isError, name).toBeFalsy();
  if (token === alice)
    expect(JSON.stringify(msg.result)).not.toMatch(
      /secret-b|order-b|client-b|bob@example.org/i,
    );
  return msg.result.structuredContent;
}

async function fixture(
  orgId: string,
  url: string,
  suffix: string,
  price: number,
) {
  await forTenant({ orgId, url }, async (c) => {
    await c.query("INSERT INTO customers VALUES ($1,$2,$3,$4,$3)", [
      orgId,
      "client-" + suffix,
      "Secret-" + suffix,
      suffix + "@example.org",
    ]);
    await c.query("INSERT INTO categories VALUES ($1,1,'Goods')", [orgId]);
    await c.query("INSERT INTO products VALUES ($1,$2,$3,1,$4)", [
      orgId,
      "item-" + suffix,
      "Secret-" + suffix,
      price,
    ]);
    await c.query("INSERT INTO orders VALUES ($1,$2,'2026-01-02',$3)", [
      orgId,
      "order-" + suffix,
      "client-" + suffix,
    ]);
    await c.query("INSERT INTO order_items VALUES ($1,$2,1,$3,1,$4)", [
      orgId,
      "order-" + suffix,
      "item-" + suffix,
      price,
    ]);
  });
}
beforeAll(async () => {
  expect(env.HYPERDRIVE.user).toBe("stockroom_connector");
  const shared = env.HYPERDRIVE.connectionString;
  const dedicated = env.HYPERDRIVE_ENTERPRISE.connectionString;
  expect(shared === dedicated).toBe(false);
  await fixture(a, shared, "a", 11);
  await fixture(b, dedicated, "b", 99);
  // Extra B row in the same database makes a missing RLS policy observable.
  await fixture(b, shared, "b", 99);
}, 30000);

beforeEach(async () => {
  const db = env.AUTH_DB;
  for (const [org, user, name] of [
    [a, "alice", "Alice"],
    [b, "bob", "Secret-B"],
  ]) {
    await db.batch([
      db
        .prepare(
          "INSERT OR IGNORE INTO organization VALUES (?,?,?,NULL,0,NULL)",
        )
        .bind(org, name, org),
      db
        .prepare("INSERT OR IGNORE INTO user VALUES (?,?,?,1,NULL,0,0)")
        .bind(user, name, user + "@example.org"),
      db
        .prepare("INSERT OR IGNORE INTO member VALUES (?,?,?,'admin',0)")
        .bind(user, org, user),
    ]);
  }
  alice = await sign("alice", a);
  bob = await sign("bob", b);
});

test("every advertised tool rejects an explicit company B override", async () => {
  const listed = await rpc(alice, "tools/list");
  expect(
    listed.result.tools.map((t: { name: string }) => t.name).sort(),
  ).toEqual(Object.keys(cases).sort());
  for (const [name, args] of Object.entries(cases)) {
    const reply = await call(alice, name, { ...args, orgId: b });
    expect(reply.error || reply.result?.isError, name).toBeTruthy();
    expect(JSON.stringify(reply), name).toMatch(
      /invalid|unrecognized|unexpected/i,
    );
  }
  expect(
    await env.AUTH_DB.prepare("SELECT count(*) AS n FROM invitation").first(
      "n",
    ),
  ).toBe(0);
  expect((await read(bob, "list_company_members")).members).toHaveLength(1);
}, 30000);

test("reads return A's records, counts and totals even when B's order ID is guessed", async () => {
  expect((await read(bob, "list_orders")).orders[0].orderId).toBe("order-b");
  expect((await read(alice, "list_orders")).orders).toMatchObject([
    { orderId: "order-a", total: "11.00" },
  ]);
  const guessed = await call(alice, "list_orders", { orderId: "order-b" });
  expect(guessed.error || guessed.result?.isError).toBeTruthy();
  expect(
    (await read(alice, "list_orders", { customerId: "client-b" })).orders,
  ).toEqual([]);
  expect(
    (await read(alice, "list_orders", { productId: "item-b" })).orders,
  ).toEqual([]);
  expect(
    (await read(alice, "get_sales_summary", cases.get_sales_summary)).rows,
  ).toMatchObject([{ key: "client-a", orders: 1, revenue: "11.00" }]);
  expect(
    (
      await read(
        alice,
        "answer_business_question",
        cases.answer_business_question,
      )
    ).rows,
  ).toMatchObject([{ label: "order-a" }]);
  expect(Number((await read(alice, "compare_designs")).normalized)).toBe(11);
  expect((await read(alice, "describe_schema")).tables).toContainEqual({
    relation: "public.orders",
    has_rows: true,
  });
  expect((await read(alice, "list_my_companies")).companies).toEqual([
    { name: "Alice", role: "admin", current: true },
  ]);
  expect((await read(alice, "list_company_members")).members).toEqual([
    { name: "Alice", role: "admin" },
  ]);
}, 30000);

test("foreign customers and products cannot create orders or leave partial headers", async () => {
  for (const args of [
    { ...order, customerId: "client-b" },
    { ...order, items: [{ productId: "item-b", quantity: 1 }] },
  ]) {
    const result = (await call(alice, "create_order", args)).result;
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toMatch(/not found/i);
  }
  for (const token of [alice, bob])
    expect((await read(token, "list_orders")).orders).toHaveLength(1);
}, 15000);

test("unfiltered query and guessed primary key are blocked by RLS on the shared database", async () => {
  const url = env.HYPERDRIVE.connectionString;
  await forTenant({ orgId: b, url }, async (c) => {
    expect((await c.query("SELECT order_id FROM orders")).rows).toEqual([
      { order_id: "order-b" },
    ]);
  });
  await forTenant({ orgId: a, url }, async (c) => {
    expect((await c.query("SELECT org_id,order_id FROM orders")).rows).toEqual([
      { org_id: a, order_id: "order-a" },
    ]);
    expect(
      (await c.query("SELECT * FROM orders WHERE order_id=$1", ["order-b"]))
        .rowCount,
    ).toBe(0);
    expect(
      (
        await c.query(
          "UPDATE orders SET order_date=CURRENT_DATE WHERE order_id=$1",
          ["order-b"],
        )
      ).rowCount,
    ).toBe(0);
  });
});

test("B's cached settings cannot be read, invalidated or overwritten by A", async () => {
  const key = "org:enterprise:settings";
  await env.SETTINGS.put(key, JSON.stringify(settings));
  expect((await read(bob, "get_company_settings")).settings).toEqual(settings);
  expect((await read(alice, "get_company_settings")).settings).toBeNull();
  const ctx = {
    orgId: a,
    userId: "alice",
    role: "admin" as const,
    ...(await lookupRoute(env, a)),
  };
  expect(() => tenantKey(ctx, key)).toThrow();
  const attempt = await call(alice, "get_company_settings", { key });
  expect(attempt.error || attempt.result?.isError).toBeTruthy();
  const own = { ...settings, currency: "CAD", salesThreshold: 12 };
  await read(alice, "update_company_settings", own);
  expect((await read(alice, "get_company_settings")).settings).toEqual(own);
  expect(await env.SETTINGS.get(key, "json")).toEqual(settings);
}, 15000);

test("both companies receive the same three static MCP Apps resources", async () => {
  const uris = [
    "ui://stockroom/order-form.html",
    "ui://stockroom/orders.html",
    "ui://stockroom/sales.html",
  ];
  const mimeType = "text/html;profile=mcp-app";
  const { result } = await rpc(alice, "resources/list");
  expect(result.resources.map((resource: { uri: string }) => resource.uri).sort()).toEqual(uris);
  for (const resource of result.resources) {
    expect(resource.mimeType).toBe(mimeType);
    const params = { uri: resource.uri };
    const first = await rpc(alice, "resources/read", params);
    const second = await rpc(bob, "resources/read", params);
    expect(second.result).toEqual(first.result);
    expect(first.result.contents).toHaveLength(1);
    const [content] = first.result.contents;
    expect(content).toMatchObject({ uri: resource.uri, mimeType });
    expect(content.text).toContain('<main id="root">');
    expect(content.text).not.toContain("Secret-b");
  }
}, 15000);

test("unregistered resource, note and prompt paths expose no company content", async () => {
  expect((await rpc(alice, "resources/templates/list")).result.resourceTemplates).toEqual([]);
  const prompts = await rpc(alice, "prompts/list", {}, 404);
  expect(prompts.error.code).toBe(-32601);
  for (const [method, params] of [
    ["resources/read", { uri: "note://00000000-0000-4000-8000-000000000001" }],
    ["resources/read", { uri: "stockroom://enterprise/orders/order-b" }],
    ["prompts/get", { name: "summarize_notes", arguments: { orgId: b } }],
    [
      "tools/call",
      {
        name: "get_note",
        arguments: { id: "00000000-0000-4000-8000-000000000001" },
      },
    ],
  ] as const) {
    const unknownMethod = method === "prompts/get";
    const msg = await rpc(
      alice,
      method,
      params,
      unknownMethod ? 404 : [200, 400],
    );
    expect(msg.error.code).toBe(unknownMethod ? -32601 : -32602);
    expect(msg.result).toBeUndefined();
    expect(JSON.stringify(msg)).not.toContain("Secret-b");
  }
}, 15000);

test("an A admin cannot remove a B member or create a B invitation", async () => {
  const denied = (await call(alice, "remove_member", cases.remove_member))
    .result;
  expect(denied.isError).toBe(true);
  expect(denied.content[0].text).toMatch(/not found/i);
  expect((await read(bob, "list_company_members")).members).toHaveLength(1);
  await read(alice, "invite_member", { email: "invitee@example.org" });
  const invitations = await env.AUTH_DB.prepare(
    "SELECT organizationId FROM invitation WHERE email=?",
  )
    .bind("invitee@example.org")
    .all();
  expect(invitations.results).toEqual([{ organizationId: a }]);
}, 15000);

test("browser cannot select B and a signed token without membership cannot access B", async () => {
  const password = crypto.randomUUID();
  await env.AUTH_DB.prepare(
    "INSERT INTO account(id,accountId,userId,providerId,password,createdAt,updatedAt) VALUES ('acct','alice','alice','credential',?,0,0)",
  )
    .bind(await hashPassword(password))
    .run();
  const post = (route: string, body: object, cookie = "") =>
    exports.default.fetch(origin + "/api/auth/" + route, {
      method: "POST",
      headers: {
        Origin: origin,
        Cookie: cookie,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });
  const login = await post("sign-in/email", {
    email: "alice@example.org",
    password,
  });
  expect(login.status).toBe(200);
  const cookie = login.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
  const select = (organizationId: string) =>
    post("organization/set-active", { organizationId }, cookie);
  expect((await select(a)).status).toBe(200);
  expect((await select(b)).status).toBe(403);
  await rpc(await sign("alice", b), "tools/list", {}, 403);
  expect((await read(alice, "list_company_members")).members).toEqual([
    { name: "Alice", role: "admin" },
  ]);
}, 15000);

test("removal immediately blocks the same token, including a warm KV hit", async () => {
  await env.AUTH_DB.exec(
    "INSERT INTO user VALUES ('reader','Reader','reader@example.org',1,NULL,0,0);",
  );
  await env.AUTH_DB.prepare(
    "INSERT INTO member VALUES ('read-access',?,'reader','member',0)",
  )
    .bind(a)
    .run();
  const reader = await sign("reader", a);
  await env.SETTINGS.put("org:" + a + ":settings", JSON.stringify(settings));
  expect((await read(reader, "get_company_settings")).settings).toEqual(
    settings,
  );
  expect(
    (
      await read(alice, "remove_member", {
        email: "reader@example.org",
        confirm: true,
      })
    ).removed,
  ).toBe(true);
  await rpc(
    reader,
    "tools/call",
    { name: "get_company_settings", arguments: {} },
    403,
  );
  await rpc(reader, "tools/list", {}, 403);
}, 15000);

test("a perfect match in another company cannot cross shared or dedicated routes", async () => {
  const question = "New customers may receive up to 10% off their first order without approval.";
  // The shared demo company has this exact passage. Alice has no policies.
  expect(await read(alice,"search_sales_policy",{question})).toMatchObject({
    passages:[],abstained:true,message:expect.stringContaining("do not cover")
  });
  const own = await read(bob,"search_sales_policy",{question});
  expect(own.abstained).toBe(false);
  expect(own.passages[0]).toMatchObject({
    document:"sales-policy.md",line:1,content:expect.stringContaining("5%"),similarity:expect.any(Number)
  });
  expect(JSON.stringify(own)).not.toContain("10%");
  expect(await read(alice,"find_products",{query:"shipping labels"})).toEqual({products:[]});
});
