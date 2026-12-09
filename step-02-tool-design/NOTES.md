https://learn-mcp-step-02.johntmoy13.workers.dev/mcp

## Tool design comparison

Both examples look up a saved note by ID. The deliberately bad version is in [bad-get-note.ts](examples/bad-get-note.ts). The Worker serves [get_note](src/index.ts).

| Design choice | `do_thing` | `get_note` |
| --- | --- | --- |
| Name | Gives the model no clue that it reads notes. | Uses the words “get” and “note,” which match requests to retrieve a saved note. |
| Description | Omitted. | Says it reads the full text of one note when the exact ID is known. |
| Input | Accepts any string or no value at all. A title or blank string passes validation. | Requires a UUID in `id` and tells the model where to get one. |

For “Show me the full Delivery note,” the model can use `list_notes` to find its ID, then call `get_note`. The clearer name and description help tool selection, and the schema rejects a title passed in place of an ID. That’s why we expect `get_note` to be called correctly more often. This comparison is based on the tool definitions.

## Reflection

- What I learned: I learned that multiple tools are called based on key words and that they should be well defined.
- What was hard and how I got past it: The hardpat was seeing the tool calling in ChatGPT. But when i gave it a prompt to show me the tool calling then i got the querry and the response in the answer
- What I will learn next on my own: i will study workers kv more and that how can i leverage it in my networking projects. 
