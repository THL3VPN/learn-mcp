import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

// Standalone comparison example. The Worker does not register this tool.
export function registerBadGetNote(server: McpServer, notes: KVNamespace) {
  server.registerTool("do_thing", {
    inputSchema: z.object({ value: z.string().optional() }),
  }, async ({ value }) => {
    const note = await notes.get(`note:${value}`);
    return { content: [{ type: "text", text: note ?? "Not found." }] };
  });
}
