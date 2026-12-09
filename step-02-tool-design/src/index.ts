import { env } from "cloudflare:workers";
import { McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { z } from "zod";

const noteId = z.uuid({
  error: "Use the exact note ID from list_notes or create_note.",
}).describe("Exact note ID returned by list_notes or create_note.");
const title = z.string({ error: "Provide a title as text." }).trim()
  .min(1, { error: "Enter a nonblank title." })
  .max(120, { error: "Shorten the title to 120 characters or fewer." })
  .describe("A short title for the note.");
const body = z.string({ error: "Provide the note body as text." })
  .max(4000, { error: "Shorten the note body to 4,000 characters or fewer." })
  .refine((value) => value.trim().length > 0, { message: "Enter a nonblank note body." })
  .describe("Full text of the note, up to 4,000 characters.");
const limitError = "Use a whole-number limit from 1 to 50, or omit it to use 20.";
const cursorError = "Use nextCursor from list_notes, or omit cursor to start on the first page.";
const noteSummary = z.object({ id: noteId, title });
const noteSchema = noteSummary.extend({ body });

function result<T extends Record<string, unknown>>(text: string, data: T) {
  return { content: [{ type: "text" as const, text }], structuredContent: data };
}

function toolError(text: string) {
  return { isError: true as const, content: [{ type: "text" as const, text }] };
}

function createServer() {
  const server = new McpServer({ name: "learn-mcp-step-02", version: "0.1.0" });
  const notes = env.NOTES;

  server.registerTool("list_notes", {
    title: "List notes",
    description: "Browse saved note titles and IDs. Use this to find a note ID before reading or deleting it.",
    inputSchema: z.object({
      limit: z.int({ error: limitError }).min(1, { error: limitError }).max(50, { error: limitError }).default(20).describe("Maximum notes on this page."),
      cursor: z.string({ error: cursorError }).min(1, { error: cursorError }).optional().describe("Opaque nextCursor from the previous page."),
    }).strict(),
    outputSchema: z.object({
      notes: z.array(noteSummary),
      nextCursor: z.string().optional(),
    }),
    annotations: { readOnlyHint: true },
  }, async ({ limit, cursor }) => {
    const page = await notes.list<{ title: string }>({ prefix: "note:", limit, cursor });
    const summaries = page.keys.flatMap((key) => key.metadata
      ? [{ id: key.name.slice("note:".length), title: key.metadata.title }]
      : []);
    const data = page.list_complete ? { notes: summaries } : { notes: summaries, nextCursor: page.cursor };
    const count = summaries.length;
    const summary = count === 0 ? "No notes on this page." : `Found ${count} note(s) on this page.`;
    return result(page.list_complete ? summary : `${summary} More results are available.`, data);
  });

  server.registerTool("get_note", {
    title: "Read a note",
    description: "Read the full text of one saved note when its exact ID is known.",
    inputSchema: z.object({ id: noteId }).strict(),
    outputSchema: noteSchema,
    annotations: { readOnlyHint: true },
  }, async ({ id }) => {
    const note = await notes.get<z.infer<typeof noteSchema>>(`note:${id}`, "json");
    if (!note) return toolError(`Note ${id} was not found. Use list_notes to check available IDs.`);
    return result(`Retrieved "${note.title}" (${id}).`, note);
  });

  server.registerTool("create_note", {
    title: "Create a note",
    description: "Save a new note with a title and body for later retrieval. Returns its new ID.",
    inputSchema: z.object({ title, body }).strict(),
    outputSchema: noteSummary,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
  }, async ({ title, body }) => {
    const id = crypto.randomUUID();
    await notes.put(`note:${id}`, JSON.stringify({ id, title, body }), { metadata: { title } });
    return result(`Saved "${title}" (${id}).`, { id, title });
  });

  server.registerTool("delete_note", {
    title: "Delete a note",
    description: "Permanently remove one saved note when the user requests deletion and its exact ID is known.",
    inputSchema: z.object({ id: noteId }).strict(),
    outputSchema: z.object({ id: noteId }),
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
  }, async ({ id }) => {
    await notes.delete(`note:${id}`);
    return result(`Deletion accepted for note ${id}.`, { id });
  });

  return server;
}

const handleMcp = createMcpHandler(createServer);

export default {
  fetch(request, env, ctx) {
    if (new URL(request.url).pathname !== "/mcp") {
      return new Response("Not found", { status: 404 });
    }
    return handleMcp(request, env, ctx);
  },
} satisfies ExportedHandler<Env>;
