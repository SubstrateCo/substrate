import { readOptional, safePath } from "./paths.ts";
import { createHash } from "node:crypto";
import { rename, unlink, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { pathToFileURL } from "node:url";

/** OpenCode ignores MCP alwaysLoad metadata; retain its executors and change only exposure. */
export async function prepareOpenCodeTools(folder: string, names: readonly string[]) {
  // https://opencode.ai/docs/build/plugins/server#tools: updates replay after MCP refreshes.
  const source = `export default {
  id: "harness.preload-tools",
  async setup(ctx) {
    await ctx.tool.transform((editor) => {
      for (const name of ${JSON.stringify(names)})
        editor.update(name, (tool) => {
          tool.options = { ...tool.options, codemode: false };
        });
    });
  },
};
`;
  const hash = createHash("sha256").update(source).digest("hex");
  const path = await safePath(folder, `.substrate/plugins/${hash}/index.js`, false, true);
  if ((await readOptional(path)) !== source) {
    const temporary = `${path}.${crypto.randomUUID()}.tmp`;
    try {
      await writeFile(temporary, source, { mode: 0o600 });
      await rename(temporary, path);
    } finally {
      await unlink(temporary).catch(() => {});
    }
  }
  return pathToFileURL(dirname(path)).href;
}
