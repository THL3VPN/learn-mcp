Live MCP URL (replace with your deployed URL): `https://learn-mcp-step-01.<YOUR-SUBDOMAIN>.workers.dev/mcp`

## Run locally

From `step-01-hello-world/`, run:

```bash
npm ci
npm run dev
```

## Test

In a second terminal in the same folder, run `npm run typecheck` and `npm test`. The Workers tests include 20 concurrent greetings and check that each response matches its request.

Start MCP Inspector:

```bash
npx -y @modelcontextprotocol/inspector --transport http --server-url http://127.0.0.1:8787/mcp
```

Open the Inspector URL printed in the terminal and connect over **Streamable HTTP**. Use **Tools → List Tools**, then call `greet` with `{"name":"Ada"}` and `get_time` with `{"timezone":"Asia/Karachi"}`. Expect `Hello, Ada!` and a Karachi local time with its UTC timestamp.

## Deploy

Run `npx wrangler login --device --browser=false` if you need to sign in. Check your bootcamp account with `npx wrangler whoami`, then run `npm run deploy`.

Append `/mcp` to the HTTPS Worker URL Wrangler prints. Repeat the Inspector test with that URL, then use it in Claude and ChatGPT.

## Reflection

- What I learned:I learned what is wrnagler, how it is used in connecting with the cloudflare account. As a network enginner this tool will be very helpful for me in other projects.
- What was hard and how I got past it: understanding the flow of the mcp server. I thought the code will run on my laptop and like cloudflare tunnel there will be a proxy to my laptop but in this app the code was pushed to cloudflare
- What I will learn next on my own: I will learn more on what cloudflare workers can do plus how mcp inspector works. Also the internal tool calling flow is a bit unclear i will work on learning that too.
