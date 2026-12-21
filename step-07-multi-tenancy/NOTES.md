Live server: https://learn-mcp-step-07.johntmoy13.workers.dev/mcp

# Step 07 notes: Multi-Tenant MCP Servers and Databases

Route: ___ (Semester edition / On my own / FDE Hackathon)  
Hours: in class ___ · at home ___ · total ___

## What I built and how to run it

In step 6 I connected Stockroom to Neon using Hyperdrive. In this step I used the same MCP server for two companies, North Supply and South Retail.

I used Alice for both companies. When I connect as Alice I can select either company. She is a member in North Supply and an admin in South Retail. Bob only gets South Retail in the company picker.

The company comes from the verified token. On every call the server checks the membership table in D1 to see if the user still belongs to that company and what their current role is. So if I remove a member, their next call fails even if their token hasn't expired.

Run these commands from `step-07-multi-tenancy/` with dependencies installed. The test runner needs PostgreSQL server tools on PATH.

```bash
npm run typecheck
npm test
npm run db:check-routes
```

The tests use disposable local databases. The route check uses the two restricted connections configured in the ignored local `.env` file. For the local Worker, run `npm run dev -- --compatibility-date 2026-12-17` with the installed runtime. The deployed Worker uses 2026-12-20.

## My decisions

I used shared tables with row-level security for North Supply because I can manage several companies with one set of tables and migrations. For South Retail I created a separate Neon project and connected it using a second Hyperdrive config. This way I can restore South Retail's database independently.

Both databases are named `neondb`. To check which one I was using, I compared the Neon endpoints using `npm run db:check-routes`. North Supply used `HYPERDRIVE` and South Retail used `HYPERDRIVE_ENTERPRISE`.

Hyperdrive reuses connections. If I leave North Supply's company ID on a connection, the next request could use it by mistake. I set the company ID for one transaction so it clears when the transaction ends.

## Tenant isolation evidence

| Deployed account | North Supply | South Retail |
| --- | --- | --- |
| Alice | Member | Admin |
| Bob | No membership | Member |

The deployed OAuth check reached consent for both of Alice's choices without looping. After Alice reconnected to South Retail, her original token still selected North Supply. Bob's picker offered only South Retail. Both member sessions received a 403-style refusal when attempting to change settings.

The local suite passed 86 tests across 8 files, including 9 [tenant isolation tests](test/tenancy/isolation.test.ts). The [test results](TENANCY.md#tenant-isolation-results) distinguish an unsupported order ID argument from a database query that actually tries to read another company's row.

## Client checks

- ChatGPT: I tested with Alice and Bob and took screenshots for both users.
- Claude: South Retail showed three orders. When I tried changing the sales threshold from 72007 to 73007 as a member, I got a 403 and the threshold stayed at 72007. Claude could not retrieve the North Supply order through the South Retail connection. See [the refusal](claude.png), [orders and settings](claude-2.png) and [the cross-company request](claude-3.png).


## Reflection

- What I learned: I learned how to connect two Neon databases to one MCP server using Hyperdrive and how the same user can have different roles in two companies.
- What was hard, and how I got past it: The company picker worked locally but I couldn't sign in after deploying. I set the missing Better Auth secret in Cloudflare and checked that Alice could pick each company without getting stuck in a loop.
- What I will learn next on my own: I will try running the same SQL query in Neon
