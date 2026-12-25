import type { TenantContext } from "./tenant";
import { Buffer } from "node:buffer";
import type { McpServer } from "@modelcontextprotocol/server";
import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import {
  decimal, groupBy, hasDuplicateProducts, id, orderDraft, orderFilters,
  orderFormUri, orderInput, orderPage, ordersUri, receipt, salesUri, summary,
} from "./order-contract";
import { z } from "zod";
import type { Transaction } from "./db/router";

const lines = `FROM public.orders o
 JOIN public.order_items i USING (org_id, order_id)`;
const customers = " JOIN public.customers c USING (org_id, customer_id)";
const products = " JOIN public.products p USING (org_id, product_id)";
const revenue = "sum(i.quantity * i.unit_price)";

const dimensions = {
  month: { key: "to_char(o.order_date,'YYYY-MM')", label: "to_char(o.order_date,'YYYY-MM')", join: "" },
  product: { key: "p.product_id", label: "p.product_name", join: products },
  customer: { key: "c.customer_id", label: "c.customer_name", join: customers },
};

function groupedSales(group: keyof typeof dimensions, limit: number, detailed = false) {
  const { key, label, join } = dimensions[group];
  const columns = detailed
    ? `${key} AS key, left(${label},100) AS label, ${revenue} AS revenue,
       count(DISTINCT o.order_id)::int AS orders, sum(i.quantity)::int AS units`
    : `${label} AS label, ${revenue} AS value`;
  const sort = group === "month" ? key + " DESC" : revenue + " DESC," + key;
  return `SELECT ${columns} ${lines} ${join} WHERE o.org_id=$1
    GROUP BY ${key},${label} ORDER BY ${sort} LIMIT ${limit}`;
}

const queries = {
  monthly_revenue: groupedSales("month", 12),
  top_products: groupedSales("product", 10),
  best_customers: groupedSales("customer", 10),
  sales_by_category: `SELECT k.category AS label, ${revenue} AS value
  ${lines} ${products} JOIN public.categories k USING(org_id,category_id)
  WHERE o.org_id=$1 GROUP BY k.category ORDER BY value DESC,label LIMIT 20`,
  sales_by_city: `SELECT c.customer_city AS label, ${revenue} AS value
  ${lines} ${customers} WHERE o.org_id=$1 GROUP BY c.customer_city
  ORDER BY value DESC,label LIMIT 20`,
  average_order_value: `SELECT 'Average order' AS label, round(avg(total),2) AS value
  FROM (SELECT ${revenue} AS total ${lines} WHERE o.org_id=$1 GROUP BY o.order_id) totals
  HAVING count(*)>0`,
  units_sold: `SELECT p.product_name AS label, sum(i.quantity) AS value
  ${lines} ${products} WHERE o.org_id=$1 GROUP BY p.product_id,p.product_name
  ORDER BY value DESC,p.product_id LIMIT 20`,
  repeat_customers: `SELECT c.customer_name AS label,count(*) AS value
  FROM public.orders o ${customers} WHERE o.org_id=$1
  GROUP BY c.customer_id,c.customer_name HAVING count(*)>1
  ORDER BY value DESC,c.customer_id LIMIT 10`,
  monthly_order_count: `SELECT to_char(order_date,'YYYY-MM') AS label,count(*) AS value
  FROM public.orders WHERE org_id=$1 GROUP BY 1 ORDER BY 1 DESC LIMIT 12`,
  largest_orders: `SELECT o.order_id AS label, ${revenue} AS value
  ${lines} WHERE o.org_id=$1 GROUP BY o.order_id ORDER BY value DESC,label LIMIT 10`,
} as const;

const question = z.enum(
  Object.keys(queries) as [keyof typeof queries, ...(keyof typeof queries)[]],
);
const position = z.tuple([z.iso.date(), id]);

// Filter by product membership before paging, then total every line of each order.
const orderQuery = `WITH selected AS (
  SELECT o.org_id, o.order_id, o.order_date, o.customer_id
  FROM public.orders o WHERE o.org_id=$1
    AND ($2::date IS NULL OR o.order_date >= $2)
    AND ($3::date IS NULL OR o.order_date <= $3)
    AND ($4::text IS NULL OR o.customer_id=$4)
    AND ($5::text IS NULL OR EXISTS (
      SELECT 1 FROM public.order_items f WHERE f.org_id=$1
        AND f.order_id=o.order_id AND f.product_id=$5))
    AND ($6::date IS NULL OR (o.order_date,o.order_id) < ($6,$7::text))
  ORDER BY o.order_date DESC,o.order_id DESC LIMIT $8
)
SELECT o.order_id AS "orderId",to_char(o.order_date,'YYYY-MM-DD') AS date,
  o.customer_id AS "customerId",left(c.customer_name,100) AS customer,
  ${revenue} AS total
FROM selected o JOIN public.order_items i USING(org_id,order_id) ${customers}
WHERE o.org_id=$1
GROUP BY o.order_id,o.order_date,o.customer_id,c.customer_name
ORDER BY o.order_date DESC,o.order_id DESC`;

// Some hosts expose only text to the model. Keep the cursor and every bounded row.
function tabularResult<T extends Record<string, unknown>>(data: T) {
  return {
    structuredContent: data,
    content: [{ type: "text" as const, text: JSON.stringify(data) }],
  };
}

function invalid(text: string) {
  return { isError: true as const, content: [{ type: "text" as const, text }] };
}

const report = z.object({
  question,
  unit: z.enum(["PKR", "units", "orders"]),
  rows: z.array(z.object({ label: z.string(), value: decimal })),
});
const comparison = z.object({
  question: z.literal("sales_by_city"),
  flat: decimal,
  normalized: decimal,
  difference: decimal,
  packed_lines: z.number().int(),
  conflicting_customers: z.number().int(),
  affected_cities: z.number().int(),
  cities: z.array(
    z.object({
      city: z.string(),
      flat: decimal,
      normalized: decimal,
      difference: decimal,
    }),
  ),
  conflicts: z.array(
    z.object({
      customer: z.string(),
      cities: z.array(z.string()),
      current_city: z.string().nullable(),
    }),
  ),
});

// Keep all totals exact as decimal strings, including inside JSON aggregates.
const compare = `WITH raw AS (
 SELECT customer_id,customer_city,quantity*unit_price AS amount,product_id
 FROM staging.flat_sales WHERE org_id=$1
), flat AS (
 SELECT customer_city AS city,sum(amount) AS amount FROM raw GROUP BY 1
), normalized AS (
 SELECT c.customer_city AS city,${revenue} AS amount
 ${lines} ${customers} WHERE o.org_id=$1 GROUP BY 1
), differences AS (
 SELECT city,coalesce(f.amount,0) AS flat,coalesce(n.amount,0) AS normalized,
        coalesce(n.amount,0)-coalesce(f.amount,0) AS difference
 FROM flat f FULL JOIN normalized n USING(city)
), conflicts AS (
 SELECT r.customer_id AS customer,array_agg(DISTINCT r.customer_city ORDER BY r.customer_city) AS cities,
        c.customer_city AS current_city
 FROM raw r LEFT JOIN public.customers c ON c.org_id=$1 AND c.customer_id=r.customer_id
 GROUP BY r.customer_id,c.customer_city HAVING count(DISTINCT r.customer_city)>1
)
SELECT coalesce(sum(flat),0)::text AS flat,coalesce(sum(normalized),0)::text AS normalized,
 coalesce(sum(difference),0)::text AS difference,
 (SELECT count(*)::int FROM raw WHERE product_id LIKE '%|%') AS packed_lines,
 (SELECT count(*)::int FROM conflicts) AS conflicting_customers,
 count(*) FILTER(WHERE difference<>0)::int AS affected_cities,
 ARRAY(SELECT json_build_object('city',city,'flat',flat::text,'normalized',normalized::text,
   'difference',difference::text) FROM differences WHERE difference<>0
   ORDER BY abs(difference) DESC,city LIMIT 20) AS cities,
 ARRAY(SELECT row_to_json(x) FROM (SELECT * FROM conflicts ORDER BY customer LIMIT 10) x) AS conflicts
FROM differences`;

const annotations = { readOnlyHint: true, destructiveHint: false };
function unavailable() {
  return {
    isError: true as const,
    content: [
      {
        type: "text" as const,
        text: "Sales unavailable. Check the database connection, migrations and read permissions, then retry.",
      },
    ],
  };
}
class OrderInputError extends Error {}

export function registerSales(server: McpServer, tenant: TenantContext, transact: Transaction) {
  const { orgId } = tenant;
  registerAppTool(server, "open_order_form", {
    title: "Prepare an order",
    description:
      "Open an editable form when the user wants to start, draft, fill in or review a new order. " +
      "Open it blank or prefill the supplied customerId and items. The user can add or remove products and change quantities. " +
      "Opening the form saves nothing. The user submits it with Create order.",
    _meta: { ui: { resourceUri: orderFormUri } },
    annotations: { ...annotations, idempotentHint: true, openWorldHint: false },
    inputSchema: orderDraft,
    outputSchema: orderDraft,
  }, async draft => {
    if (hasDuplicateProducts(draft.items))
      return invalid("Combine repeated products into one line per product and retry.");
    return {
      structuredContent: draft,
      content: [{
        type: "text",
        text: "Order draft only. Enter a customer ID and distinct product IDs with whole quantities. Review before creating the order.",
      }],
    };
  });
  server.registerTool("create_order", {
    title: "Submit an order",
    description:
      "Save one order for today (UTC) only when the user explicitly asks to place or submit it. " +
      "For a draft or review, use open_order_form. Require customerId and 1–50 distinct products with positive whole quantities. " +
      "The server uses catalog prices. Each successful call creates a separate order.",
    annotations: {
      readOnlyHint: false, destructiveHint: false,
      idempotentHint: false, openWorldHint: false,
    },
    inputSchema: orderInput,
    outputSchema: receipt,
  }, async ({ customerId, items }) => {
    if (hasDuplicateProducts(items))
      return invalid("Combine repeated products into one line per product and retry.");
    const productIds = items.map(item => item.productId);

    const orderId = crypto.randomUUID();
    const date = new Date().toISOString().slice(0, 10);
    try {
      const data = await transact(async client => {
        const header = await client.query(
          `INSERT INTO public.orders (org_id, order_id, order_date, customer_id)
           SELECT org_id, $2, $3, customer_id FROM public.customers
           WHERE org_id=$1 AND customer_id=$4`,
          [orgId, orderId, date, customerId],
        );
        if (!header.rowCount)
          throw new OrderInputError("Customer not found. Check customerId and retry.");

        // One statement snapshots all prices and computes the exact decimal total.
        const result = await client.query(
          `WITH inserted AS (
             INSERT INTO public.order_items
               (org_id, order_id, line_no, product_id, quantity, unit_price)
             SELECT p.org_id, $2, input.line_no::int, p.product_id,
                    input.quantity, p.current_price
             FROM unnest($3::text[], $4::int[]) WITH ORDINALITY
               AS input(product_id, quantity, line_no)
             JOIN public.products p ON p.product_id=input.product_id
             WHERE p.org_id=$1
             RETURNING quantity, unit_price
           )
           SELECT count(*)::int AS count, sum(quantity * unit_price) AS total
           FROM inserted`,
          [orgId, orderId, productIds, items.map(item => item.quantity)],
        );
        const { count, total } = result.rows[0];
        if (count !== items.length)
          throw new OrderInputError("Product not found. Check each productId and retry.");

        const saved = receipt.parse({ orderId, date, lineCount: count, total, currency: "PKR" });
        return saved;
      });
      return {
        structuredContent: data,
        content: [{ type: "text", text: `Created order ${orderId} with ${data.lineCount} lines for ${data.total} PKR.` }],
      };
    } catch (error) {
      if (error instanceof OrderInputError)
        return { ...invalid(error.message), _meta: { orderRejected: true } };
      return invalid(`Could not confirm order ${orderId}. Check list_orders before retrying to avoid a duplicate.`);
    }
  });
  registerAppTool(server, "list_orders", {
    title: "Browse individual orders",
    description:
      "Show a table of individual orders when the user wants to browse recent orders, check who ordered or inspect order totals. " +
      "Each row shows the date, order ID, customer and full PKR total, newest first. " +
      "Filter by inclusive dates, exact customerId or productId. Default 20 rows, maximum 50. " +
      "For the next page, repeat the filters with nextCursor as cursor.",
    _meta: { ui: { resourceUri: ordersUri } },
    annotations,
    inputSchema: orderFilters,
    outputSchema: orderPage,
  }, async ({ startDate, endDate, customerId, productId, limit = 20, cursor }) => {
    if (startDate && endDate && startDate > endDate)
      return invalid("Choose an endDate on or after startDate.");
    let after: z.infer<typeof position> | undefined;
    if (cursor) {
      try {
        after = position.parse(JSON.parse(Buffer.from(cursor, "base64url").toString()));
      } catch {
        return invalid("Invalid cursor. Restart without it or use the previous nextCursor.");
      }
    }
    try {
      const rows = await transact(async client =>
        (await client.query(orderQuery, [
          orgId, startDate, endDate, customerId, productId, after?.[0], after?.[1], limit + 1,
        ])).rows);
      const last = rows[limit - 1];
      const nextCursor = rows.length > limit
        ? Buffer.from(JSON.stringify([last.date, last.orderId])).toString("base64url")
        : null;
      const data = orderPage.parse({ orders: rows.slice(0, limit), currency: "PKR", nextCursor });
      const result = tabularResult(data);
      // Count both representations, including escaped text, against the host budget.
      if (Buffer.byteLength(JSON.stringify(result)) > 130_000)
        return invalid("This page is too large. Request fewer orders with a smaller limit.");
      return result;
    } catch {
      return unavailable();
    }
  });
  registerAppTool(server, "get_sales_summary", {
    title: "Compare sales revenue",
    description:
      "Show a bar chart when the user wants to compare sales revenue or see how sales changed over time. " +
      "Group by month for a trend, product for product comparisons or customer for customer comparisons. " +
      "Each bar shows PKR revenue with order counts and units. Months appear newest first, products and customers highest revenue first. " +
      "Default 12 groups, maximum 20.",
    _meta: { ui: { resourceUri: salesUri } },
    annotations,
    inputSchema: z.object({ groupBy, limit: z.int().min(1).max(20).optional() }).strict(),
    outputSchema: summary,
  }, async ({ groupBy, limit = 12 }) => {
    try {
      const rows = await transact(async client =>
        (await client.query(groupedSales(groupBy, limit + 1, true), [orgId])).rows);
      const data = summary.parse({
        groupBy, currency: "PKR", rows: rows.slice(0, limit), truncated: rows.length > limit,
      });
      return tabularResult(data);
    } catch {
      return unavailable();
    }
  });
  server.registerTool(
    "answer_business_question",
    {
      description:
        "Answer a specific sales question with a named report, such as average order value, sales by city or repeat customers. " +
        "For a revenue chart by month, product or customer, use get_sales_summary. For individual orders, use list_orders. " +
        "Rankings use PKR revenue except units_sold and repeat_customers (order count). Monthly reports show up to 12 active months, " +
        "rankings up to 10 entries, breakdowns and units up to 20. Values are exact decimal strings.",
      annotations,
      inputSchema: z.object({ question }).strict(),
      outputSchema: report,
    },
    async ({ question }) => {
      try {
        const rows = await transact(
          async (client) =>
            (await client.query(queries[question], [orgId])).rows,
        );
        const unit =
          question === "units_sold"
            ? "units"
            : question === "repeat_customers" ||
                question === "monthly_order_count"
              ? "orders"
              : "PKR";
        const data = report.parse({ question, unit, rows });
        return tabularResult(data);
      } catch {
        return unavailable();
      }
    },
  );
  server.registerTool(
    "compare_designs",
    {
      description:
        "Use to explain why spreadsheet revenue by city differs from normalized sales for this company. Shows up to 20 changed cities and 10 customer IDs with conflicting cities. Difference is normalized minus flat in PKR. Flat counts each spreadsheet line once.",
      annotations,
      inputSchema: z.object({}).strict(),
      outputSchema: comparison,
    },
    async () => {
      try {
        const data = await transact(async (client) =>
          comparison.parse({
            question: "sales_by_city",
            ...(await client.query(compare, [orgId])).rows[0],
          }),
        );
        return {
          structuredContent: data,
          content: [
            {
              type: "text",
              text: `Flat ${data.flat} PKR, normalized ${data.normalized} PKR, difference ${data.difference} PKR. ${data.packed_lines} packed lines can undercount products. ${data.conflicting_customers} customers have conflicting cities, which can split their sales across cities.`,
            },
          ],
        };
      } catch {
        return unavailable();
      }
    },
  );
}
