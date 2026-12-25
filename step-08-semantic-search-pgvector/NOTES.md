Live server: https://learn-mcp-step-08.johntmoy13.workers.dev/mcp

# Step 08 notes: Search by Meaning with pgvector

Route: FDE Hackathon 
Hours: in class 04 · at home 20 · total 24  
Defence video: ___

## What I built and how to run it

In step 8 I connected two companies to the same MCP server. In this step I added search for their sales policies and products. I split each policy into numbered rules so I could check the exact line behind an answer.

I used `@cf/baai/bge-m3` on Workers AI to turn each rule, product description and question into a vector of 1,024 numbers. I used the same model for all three so pgvector could compare them by cosine distance.

Run these commands from `step-08-semantic-search-pgvector/` with PostgreSQL 16 and pgvector installed. The local tests need `initdb` and `pg_ctl` on PATH.

```bash
npm ci
npm run typecheck
npm test
EMBEDDINGS=test npm run eval:retrieval
```

The tests and offline evaluation use disposable local databases.

For the live evaluation, use `npm run eval:retrieval` with the Step 08 owner connections in `.env.migrations` and Workers AI credentials in `.workers-ai.local`. Both files are private. The setup commands are `npm run db:migrate:all` for both branches, `npm run embed` to load the sample policies and product vectors, and `npm run deploy` to publish the Worker. The loader replaces the sample policy in each company.

## My decisions

The lowest score I got for a correct citation was 0.732. The highest score for a question the policies didn't cover was 0.516. I chose 0.62 between the two. If no passage reaches that score, `search_sales_policy` returns an empty list and tells the client to say the policies don't cover the question.

I tried searching for P03, P07 and P11 by meaning. None came first. I changed `find_products` to put an exact product code first and rank the remaining products by similarity. All three codes came first when I tried again.

I added an HNSW index on both databases. With five passages in each company, `EXPLAIN ANALYZE` showed PostgreSQL reading all five and sorting them by distance. I left the planner to choose the scan.

## Tenant isolation and policy changes

The company comes from the verified sign-in. North Supply uses the shared database and South Retail uses its own database. I set `app.tenant_id` for one transaction. Both policy tables have forced row-level security, so even an exact match from another company stays hidden.

I used Alice as an admin in South Retail to replace `step08-delivery-check.md` with two rules. The server embedded both rules and replaced the previous passages in one transaction. When I asked about dispatch and collection together, the search only returned the Saturday collection rule on line 2. [Alice's test](chatgpt-5.png)

I then tried changing Friday dispatches to Sunday as Bob. He is a member in South Retail and got a 403. I searched for the rules separately and found Friday dispatches on line 1 and Saturday collections on line 2. [Bob's test](chatgpt-6.png)

## Retrieval and client checks

The fixed set in `evals/retrieval.json` has five answerable questions and one off-topic question per company. A hit requires the expected document and line among the three returned passages.

| Evaluation | Found in top three | Correct abstentions | Threshold |
|---|---:|---:|---:|
| Workers AI bge-m3 | 10/10 | 2/2 | 0.62 |
| Offline test embedder | 10/10 | 2/2 | 0.30 |

The local suite passed 91 tests before I added the two [policy write tests](test/mcp.test.ts#L543). I ran the live evaluation again after replacing the delivery document and got the same results. The GitHub Actions run is pending.

| Check | Result | Evidence |
|---|---|---|
| North Supply first order | 10% without approval, `sales-policy.md` line 1 | [ChatGPT](chatgpt.png) · [Claude](claude.png) |
| Free international shipping | Both clients said the policies did not cover it | [ChatGPT](chatgpt-2.png) · [Claude](claude-2.png) |
| Sealing boxes for shipping | P08, Packing tape | [ChatGPT](chatgpt-3.png) · [Claude](claude-3.png) |
| South Retail first order | 5% without approval, `sales-policy.md` line 1 | [ChatGPT](chatgpt-4.png) · [Claude](claude-4.png) |

## Reflection

- What I learned: I learned how to search by meaning and how to use a similarity score to decide when to say the policy doesn't cover a question.
- What was hard, and how I got past it: I added two delivery rules but got only one back when I asked about both together. I searched for each rule separately and checked the line numbers.
- What I will learn next on my own: I will try asking the same question in different ways and see how the scores change in Neon.
