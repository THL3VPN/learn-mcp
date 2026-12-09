import { McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { z } from "zod";

function createServer() {
  const server = new McpServer({ name: "learn-mcp-step-01", version: "0.1.0" });

  server.registerTool(
    "greet",
    {
      description: "Return a friendly greeting for the given name.",
      inputSchema: z.object({ name: z.string().trim().min(1).max(100) }),
      outputSchema: z.object({ greeting: z.string() }),
      annotations: { readOnlyHint: true },
    },
    async ({ name }) => {
      const greeting = `Hello, ${name}!`;
      return {
        content: [{ type: "text", text: greeting }],
        structuredContent: { greeting },
      };
    },
  );

  server.registerTool(
    "get_time",
    {
      description: "Get the current time in an optional IANA time zone such as Asia/Karachi. Defaults to UTC.",
      inputSchema: z.object({ timezone: z.string().trim().min(1).max(100).optional() }),
      outputSchema: z.object({ utc: z.string(), localTime: z.string() }),
      annotations: { readOnlyHint: true },
    },
    async ({ timezone = "UTC" }) => {
      let formatter: Intl.DateTimeFormat;
      try {
        formatter = new Intl.DateTimeFormat("en", {
          timeZone: timezone,
          dateStyle: "full",
          timeStyle: "long",
        });
        // Intl also accepts numeric offsets, but this tool accepts named zones.
        if (/^[+-]/.test(timezone)) throw new RangeError("Expected a named time zone");
      } catch (error) {
        if (!(error instanceof RangeError)) throw error;
        return {
          isError: true,
          content: [{ type: "text", text: "Use an IANA time zone such as UTC or Asia/Karachi." }],
        };
      }

      const now = new Date();
      const localTime = formatter.format(now);
      return {
        content: [{ type: "text", text: localTime }],
        structuredContent: { utc: now.toISOString(), localTime },
      };
    },
  );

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
