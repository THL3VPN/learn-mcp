https://learn-mcp-step-06.johntmoy13.workers.dev/mcp

# Step 06 — Stockroom orders and sales on Neon

## Client tests

| Client | First five orders | Next five orders | Order evidence |
| --- | --- | --- | --- |
| Claude | [First page](claude.png) | [Second page](claude-2.png) | [Created order](claude-3.png) |
| ChatGPT | [First page](chatgpt.png) | [Second page](chatgpt-2.png) | [Retrieved saved order](chatgpt-3.png) |

Both clients returned the same ten distinct orders. Page one ended with `SO-10725` and page two began with `SO-10724`. Three orders shared the date 31 December 2025, so the cursor uses both the date and the order ID to break ties.

Claude created order `be39b492-c9f6-4400-b7a9-fed45df1e821` for C01. Two units of P01 at PKR 1,450 each and one P02 at PKR 320 came to **PKR 3,220**. ChatGPT retrieved the same ID and total. This confirms that the saved order was visible across clients. The ChatGPT screenshot covers retrieval only.

The server copies each current catalog price into `unit_price` when it creates the order. The header and lines share one transaction. The rollback test submitted one valid product and one missing product, then verified that both table counts stayed unchanged.

## Debugging the missing rows in Claude

Claude initially reported five orders without displaying them. The text response contained only a count. The rows and cursor were in `structuredContent`. The server now includes the same bounded data in both formats. A text-only regression test fetched two pages using the returned cursor. The 2026 filter was a separate issue. All the original sample orders were dated 2025.

Before the client writes, the deployed server returned **PKR 7,369,400** in total revenue for each grouping across 12 months, 11 products and 7 customers. The integration suite passed all 65 tests after the response fix.

## Where the company comes from

The Worker verifies the token and checks current membership in D1. Each sales tool passes that verified company to `forTenant`. On one PostgreSQL connection the helper begins a transaction, sets `app.tenant_id` with a bound parameter and transaction-local scope, runs the queries and commits or rolls back. The setting expires at the transaction boundary, so the next company can reuse the pooled connection. Hyperdrive query caching stays off because identical SQL can have different answers for different transaction settings.

The six protected tables include `staging.flat_sales`, which the comparison tool still reads. The D1 membership tool uses its own organization filter and admin check. No tool accepts a company ID.

## Fault drills

I used temporary copies of the code and fresh local PostgreSQL databases with fictional data. Each run changed one thing.

| Planted fault | What detected it | Why |
| --- | --- | --- |
| Replaced the policy's write condition with `WITH CHECK (true)` | All five foreign insert probes failed. | A plain insert without a returning clause tests the new row on its own. An update alone missed this fault because the read policy could still block it. Staging is read-only for the connector. |
| Ran `list_orders` outside `forTenant` | The pagination test failed on a day with known orders. | With no company set the query returned nothing. Checking only for leaks would have missed the loss of legitimate data. |
| Removed the company predicate from `monthly_order_count` while keeping its parameter | The ordinary matrix passed. The separate query check failed on that report. | RLS still hid the other company's orders. Without RLS the report counted both companies and broke the expected totals and tenant boundaries. |

## Run the checks

From the step folder with PostgreSQL's `initdb` and `pg_ctl` on PATH, run `npm run test:integration` for the matrix and `npm run test:queries` for the explicit query filters. Both start and remove their own loopback-only database. Only the second run grants bypass to the temporary connector in that database. Never grant it on Neon. The second check covers the queries and data exercised by the tests. It cannot prove every future SQL statement has a filter.

The owner seeds data under FORCE by reading the demo company into private temporary tables and then switching to the destination company before inserting. The migration runner uses `MIGRATION_ORG_ID` (default `demo`) for company-specific operations. Changing that variable does not replay a recorded migration. Schema policies apply to all companies.

The migration rejects bypass-capable owners and unsafe connector access to definer routines or application views. An owner can change policies or grant privileges again, so its credentials stay outside the Worker. The connector must never receive arbitrary SQL from a tool caller.

## Step 06 production deployment

Neon's original administrator had BYPASSRLS. Migration 0006 uses that login to transfer the six business tables and migration ledger to stockroom_owner, a NOLOGIN role without bypass. Migration and seed scripts assume the restricted role. The Worker uses stockroom_connector through Hyperdrive. The administrator retains elevated access, so keep its credentials outside the Worker.

The production owner saw zero orders without tenant context and 491 under demo. All six business tables had forced RLS. A second migration run applied zero changes. These counts were taken before the client write tests. The response-format fix was deployed as Worker version `d6332e91-143a-4f5d-844e-4d8ca96f9a76`.

## Reflection

- What I learned : i learned how to connect and configure Hyperdrive to a Neon Postgres database.
- What was hard and how I got past it : ChatGPT showed the orders while Claude dint. It was a schema error which i fixed using codex.
- What I will learn next on my own : i will learn about connection pooling and its use caess.
