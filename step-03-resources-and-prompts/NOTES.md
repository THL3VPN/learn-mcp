https://learn-mcp-step-03.johntmoy13.workers.dev/mcp

## Summarize notes

`summarize_notes` asks the model to summarize attached note resources and use `list_notes` and `get_note` for additional notes when needed. The optional `tag` narrows the summary to notes with the matching hashtag in the title or body.

## MCP prompts and skills

MCP prompts are rarely used because they depend on the host making templates discoverable and on the user knowing when to select one. A user must deliberately pick the prompt before the host retrieves its messages and adds them to the conversation. Hosts can expose prompts through different interfaces, so a connector cannot count on users finding the same menu or command everywhere. [MCP Prompts](https://modelcontextprotocol.io/specification/2026-07-28/server/prompts)

In [Step 10](../step-10-skills-over-mcp/), the model can pick a relevant skill from its name and description when the user asks for a task. A host may also let the user select a skill directly. The host verifies the skill and applies any required approval before loading its instructions, then retrieves supporting files as needed. The same server can serve one version of a workflow to every host that supports the extension, and the workflow can start from the user's ordinary request. Coverage still depends on each host implementing the extension. [Skills over MCP](https://modelcontextprotocol.io/extensions/skills/overview) · [Client support matrix](https://modelcontextprotocol.io/extensions/client-matrix)

## Server feature review

| Feature | MCP primitive | Why it belongs there |
| --- | --- | --- |
| `list_notes` | Tool | The model can discover note titles and IDs when a request calls for them. It can choose a page size and follow the cursor. |
| `get_note` | Tool | The model can fetch a specific note by ID while answering a question, including in clients without a resource picker. |
| `create_note` | Tool | Saving a note changes KV. A named operation with validated title and body makes the write explicit. |
| `delete_note` | Tool | Deleting a note permanently changes KV. The tool takes an exact note ID and advertises its destructive behavior. |
| `note://{id}`, `resources/list`, and `resources/read` | Resource | Each note has a stable address. The host can list concrete notes by title and attach the selected note's plain-text body as context. Both access paths read the same KV record. |
| `summarize_notes` | Prompt | The user chooses a ready-made summary request and can supply an optional hashtag. The prompt returns messages that direct the model to attached resources and the notes tools. |

The list-change notification supports resource discovery. After a successful create or delete, it tells subscribed hosts to refresh their resource list. The `/mcp` route is the transport for all three primitives, and KV stores the notes.

### What should move

Keep both read paths. Use the resource when someone wants to attach a particular note, and keep the tools for model-driven lookup. Keep create and delete as tools so writes remain explicit. Keep `summarize_notes` as a prompt while it serves as a user-selected shortcut. If summarization grows into a reusable playbook with steps for choosing sources, handling gaps, and formatting results, move those instructions into a Step 10 skill so the model can load them when a request calls for them.

## Reflection

- What I learned: tools, resources, and prompts serve different purposes in MCP
- What was hard and how I got past it: MCP Inspector and navigating to the resources and prompts
- What I will learn next on my own: i will explore MCP Inspector more
