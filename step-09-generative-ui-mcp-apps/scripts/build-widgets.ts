import { mkdir, readFile, readdir, rm } from "node:fs/promises";
import { resolve } from "node:path";
import { build } from "vite";
import { viteSingleFile } from "vite-plugin-singlefile";

const root = resolve(import.meta.dirname, "../widgets");
const outDir = resolve(root, "../dist/widgets");
const entries = ["orders.html", "sales.html", "order-form.html"];

await rm(outDir, { recursive: true, force: true });
await mkdir(outDir, { recursive: true });

// Each widget runs in its own sandbox and must include its own dependencies.
for (const entry of entries) {
  await build({
    root,
    configFile: false,
    publicDir: false,
    plugins: [viteSingleFile()],
    oxc: { jsx: { runtime: "automatic" } },
    build: {
      outDir,
      emptyOutDir: false,
      rolldownOptions: { input: resolve(root, entry) },
    },
  });

  const html = await readFile(resolve(outDir, entry), "utf8");
  const markup = html.replace(/(<script\b[^>]*>)[\s\S]*?<\/script>/gi, "$1</script>");
  if (!/<script\b[^>]*>\s*[^\s<]/i.test(html) || !/<style\b[^>]*>\s*[^\s<]/i.test(html)) {
    throw new Error(`${entry} must contain inline JavaScript and CSS`);
  }
  const externalAsset = /<link\b|\s(?:src|srcset|poster)\s*=|@import\b|url\(\s*["']?(?!data:|#)/i;
  if (externalAsset.test(markup)) {
    throw new Error(`${entry} references an external asset`);
  }
}

const outputs = await readdir(outDir);
if (outputs.some(file => !entries.includes(file))) {
  throw new Error("Widget build emitted separate assets");
}
