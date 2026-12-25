import { App, applyDocumentTheme, applyHostStyleVariables, type McpUiHostContext } from "@modelcontextprotocol/ext-apps";
import type { ZodType } from "zod";

export type ToolResult = Awaited<ReturnType<App["callServerTool"]>>;

export function resultText(result: ToolResult) {
  return result.content?.find(block => block.type === "text")?.text;
}

export function readResult<T>(result: ToolResult, schema: ZodType<T>, message: string) {
  const text = resultText(result);
  if (result.isError) throw new Error(text || message);
  try {
    return schema.parse(result.structuredContent ?? JSON.parse(text ?? ""));
  } catch {
    throw new Error(message);
  }
}

export function formatTotal(total: string) {
  const [whole, fraction] = total.split(".");
  const grouped = BigInt(whole).toLocaleString("en-US");
  return fraction ? `${grouped}.${fraction}` : grouped;
}

function applyContext(context?: McpUiHostContext) {
  if (context?.theme) applyDocumentTheme(context.theme);
  if (context?.styles?.variables) applyHostStyleVariables(context.styles.variables);
  const insets = context?.safeAreaInsets;
  if (insets) {
    document.body.style.padding = [insets.top, insets.right, insets.bottom, insets.left]
      .map(value => `calc(1rem + ${value}px)`).join(" ");
  }
}

export function connectWidget(app: App) {
  app.onhostcontextchanged = applyContext;
  return app.connect().then(() => applyContext(app.getHostContext()));
}
