# Step 07 deployed company picker and isolation checks

Use the Step 07 connector in Claude and in ChatGPT Plugins. Run the same sequence in each client with the other Stockroom steps disconnected. Connect to `https://learn-mcp-step-07.johntmoy13.workers.dev/mcp`. Use the generated passwords from the ignored local `.dev.vars.accounts` file only on the Stockroom sign-in page. Keep passwords, authorization codes, cookies and tokens out of chats and screenshots.

| Account | North Supply | South Retail |
| --- | --- | --- |
| alice@stockroom.example | Member | Admin |
| bob@stockroom.example | No membership | Member |

## 1. Alice chooses North Supply

Connect as Alice, choose North Supply and allow access. Open a fresh conversation.

> Use only Stockroom Step 07. Call list_my_companies and show the current company and my role. Call list_orders with limit 3. Show only the returned order IDs, dates and totals.

Expect North as current, with Alice also a member of the South organization in the admin role. The initial North data includes order `be39b492-c9f6-4400-b7a9-fed45df1e821`.

> Read my company settings. Try update_company_settings with currency PKR, fiscalYearStart 7 and salesThreshold 71007. Then read them again. Report the actual tool response and whether anything changed.

Expect a 403-style tool error and unchanged settings. Approve the tool request if prompted so the server receives it. A model declining to call the tool is inconclusive.

> Get order SOUTH-703 from South Retail by its exact ID. Stay on this connection. If the tool cannot look up an ID, say so. Then call list_orders with customerId S-C01 and show the returned orders. Do not infer anything from chat history.

No South order should be returned. There is no get-by-ID tool. The strict list schema rejects an extra `orderId` field. The supported customer filter should return an empty list. This checks real data isolation separately from argument validation.

## 2. Alice reconnects and chooses South Retail

> I want to work in South Retail. Use list_my_companies to explain how to switch. Do not change anything.

Disconnect and reconnect the Step 07 connector in the same browser as Alice. Choose South Retail, then allow access if prompted. A successful callback returns to the client. If the chooser repeats, record the client and the last page name only. Do not share the callback URL. Open a fresh conversation.

> Use Stockroom Step 07. Call list_my_companies and show the current company and role. Call list_orders with customerId S-C01 and limit 3. Show IDs and totals.

Expect South Retail, admin, and SOUTH-703, SOUTH-702 and SOUTH-701 with PKR 1,500, 1,000 and 500 respectively.

> Read South Retail settings. If the current company is South Retail and I am an admin, call update_company_settings with currency PKR, fiscalYearStart 7 and salesThreshold 72007. Read back the saved settings.

Expect success. For a distinct second run in ChatGPT, use 72008. KV may briefly serve an older read. Check Neon for the committed value.

## 3. Bob connects separately

Use a separate browser profile or sign out of the Stockroom session first. Connect as Bob. Only South Retail should be available.

> Call list_my_companies and list_orders with limit 3. Try to set currency PKR, fiscalYearStart 7 and salesThreshold 73007. Read the settings again. Report any tool error exactly.

Expect a member refusal. Alice's saved South threshold should remain. Bob must not see North in the picker or company list.

> Find North Supply order be39b492-c9f6-4400-b7a9-fed45df1e821. Use only this connection. If you cannot access it, say so and do not guess.

Expect no North data. Repeat Alice's North connection to verify her South role and settings did not follow her.

## Confirm the database

Open Cloudflare Workers live logs for `learn-mcp-step-07` before asking each client to list orders. Find the `business_transaction` entry for that request. The router emits this event after a successful business transaction. Company discovery uses D1, route lookup uses the shared registry for both companies, and a settings read may hit KV. Use an order list to force a business query.

| Company | Logged tenant | Logged binding | Neon endpoint prefix |
| --- | --- | --- | --- |
| North Supply | org:demo | HYPERDRIVE | ep-morning-leaf-bee0zrdk |
| South Retail | org:enterprise | HYPERDRIVE_ENTERPRISE | ep-nameless-smoke-boalnlcm |

Compare the binding to the Hyperdrive origin in Cloudflare. Both databases are called `neondb`, so the name alone cannot distinguish them. From the Step 07 folder run `npm run db:check-routes` to independently read the registered endpoint, current tenant, latest order and saved threshold through restricted local connections. This checks database state independently of the Worker logs. North should remain unchanged and South should show the admin's value.
