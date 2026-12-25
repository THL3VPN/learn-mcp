Live server: https://learn-mcp-step-09.johntmoy13.workers.dev/mcp

# Step 09 notes: Generative UI with MCP Apps

Route: FDE Hackathon  
Hours: in class 0 · at home 4 · total 4

## What I built and how to run it

The Stockroom server now serves three React widgets as self-contained HTML resources. The model chooses a tool from the request, and the host uses the tool’s `_meta.ui.resourceUri` to load the matching screen. The widget reads the tool result and follows the host’s theme.

From this step’s folder, run the following commands. The tests need PostgreSQL 16 with pgvector and `initdb` and `pg_ctl` on PATH.

```bash
npm ci
npm run typecheck
npm test
npm run deploy -- --dry-run
```

`npm run build:widgets` builds all three HTML files in `dist/widgets/`. The test and deploy scripts run it automatically. Typechecking, all 94 tests and the deployment dry run passed. The live endpoint returned a 401 authentication challenge before sign-in, and OAuth discovery returned the correct MCP URL.

## My decisions

The [orders table](widgets/orders.tsx) uses `list_orders` and sends the original filters with the next cursor when the user clicks **Next page**. The server limits each page to 50 orders and caps the combined structured and text result at 130 KB. The [sales chart](widgets/sales.tsx) uses `get_sales_summary` and keeps the exact PKR amounts visible beside the bars.

The [order form](widgets/order-form.tsx) opens through the read-only `open_order_form` tool. The sandbox blocked native form submission in testing, so **Create order** validates the fields and calls `app.callServerTool` with `create_order`. The host forwards the call using the signed-in connection. The form locks while it waits and asks the user to check the order list if the outcome is uncertain.

## Claude checks on 26 December 2026

**Alice in North Supply.** The [first page](claude.png) showed two orders. **Next page** returned [SO-10730 and SO-10729](claude-2.png). Changing the second product in the draft to P01 triggered the [duplicate product warning](claude-3.png). With two P01 and one P02, the [receipt](claude-4.png) showed two lines and PKR 3,220.00. The [refreshed table](claude-5.png) showed the receipt ID once. The older order had the same total but a different ID and date.

**Bob in South Retail.** Claude listed [one company and the member role](claude-6.png). The [sales chart](claude-7.png) showed Cedar Stationery with PKR 3,000.00 from 3 orders and 12 units. When Bob asked for Alice’s North Supply order, the [request to load the order list was declined](claude-9.png). Claude returned no order details, so this check stopped before the server could test access.

## ChatGPT checks on 26 December 2026

Each account used a fresh chat in the piaic-learn-mcp project with @Stockroom Step09. Alice initially had North Supply active as a member. After reconnecting to South Retail, she appeared as its administrator. Bob was a South Retail member.

Both accounts requested five orders. The table returned the same three Cedar Stationery orders for each account.

| Order | Date | Total (PKR) |
| --- | --- | ---: |
| SOUTH-703 | 2026-12-17 | 1,500.00 |
| SOUTH-702 | 2026-12-16 | 1,000.00 |
| SOUTH-701 | 2026-12-15 | 500.00 |

Alice's chart showed PKR 3,000.00, 3 orders and 12 units in both [light](chatgpt-4.png) and [dark](chatgpt-9.png) modes. The original System setting was restored.

### ChatGPT write approvals

The plugin was set to Allow low-risk tools. The orders widget displayed the customer name, so a read-only lookup of SOUTH-703 supplied Cedar Stationery's ID, `S-C01`. In Bob's [editable form](chatgpt-6.png), the test used that ID, product `MISSING-09` and quantity 1.

One click on Create order showed Creating… and then [a generic warning](chatgpt-7.png). “Could not confirm the order. Check your orders in chat before submitting again.” ChatGPT displayed no approval dialog or explicit block. The expected product error was missing, so the cause of the failure remains unconfirmed. The [follow-up order list](chatgpt-8.png) returned the same three IDs and a null next cursor. No new order appeared.

[Alice's role](chatgpt.png) · [Alice's orders](chatgpt-2.png) · [Bob's orders](chatgpt-5.png)

## Client differences and tenant isolation

Both clients rendered the table, chart and form. ChatGPT added a second chart below the widget in its reply. Claude showed a receipt after Alice’s valid submission. ChatGPT showed a warning for Bob’s invalid product. The two submissions used different inputs, so the screenshots leave the cause of ChatGPT’s warning open.

Each callback goes through the same [membership and company check](src/index.ts#L232). The [isolation tests](test/tenancy/isolation.test.ts#L206) verify that foreign customer and product filters return no orders, sales summaries stay within the company, and attempts to create orders with another company’s IDs leave no partial orders.

## Reflection

- What I learned: I learned how to link a tool to a React widget and how the widget can call another tool through the chat when I click a button.
- What was hard, and how I got past it: ChatGPT couldn't confirm Bob's order after I clicked Create order. I asked for the latest orders again and checked the IDs. I got the same three orders back.
- What I will learn next on my own: I will try the same invalid product ID in Claude and ChatGPT.
