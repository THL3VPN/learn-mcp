https://learn-mcp-step-04.johntmoy13.workers.dev/mcp

# FDE Hackathon · Learn MCP Step 04

[Watch my project defence on YouTube — OAuth with Better Auth and Cloudflare D1](https://youtu.be/Mvt3Szxw3RU)

## How Stockroom protects personal notes

I connected Claude and ChatGPT to the same Cloudflare Worker. Better Auth handles sign-in and consent, and Cloudflare D1 stores users, sessions, company memberships and registered clients. Both connectors use Client ID Metadata Documents (CIMD), with Dynamic Client Registration (DCR) available as a fallback.

When I call `create_note`, the Worker verifies the access token and reads the user ID and selected company ID from its claims. It checks the current role in D1 on every request, so removing or demoting a member takes effect on the next call.

I store notes in Workers KV under `org:<orgId>:user:<userId>:note:<noteId>`. Listing uses the same company and user prefix. Even an admin who knows another user's note ID cannot read or delete it. Admins can call `list_company_members` for their own company.

## What I tested

All 31 automated tests passed locally. They covered OAuth sign-in and token refresh, note isolation across users and companies, member restrictions, and rejection of invalid tokens and callbacks. The metadata fetcher also rejected HTTP 301, 302, 303, 307 and 308 redirects while allowing 304 responses for cached documents.

## Reflection

- What I learned : I learned that D1 is Cloudflare's SQLite database, where Better Auth stores users, sessions and registered clients.
- What was hard and how I got past it : Getting OAuth to work in both Claude and ChatGPT was the hardest part. My allowlist blocked Claude's metadata URL and ChatGPT's public signing keys. I used Worker logs to trace the failures, corrected the allowlist and tested both sign-in flows.
- What I will learn next on my own : The current authentication is happening very slow i will read its working and try making it fast