import { launch, stopProcess } from "../process/process.ts";
import { codexExecutionConfig } from "./isolation.ts";
import { expect, test } from "bun:test";
import { once } from "node:events";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { z } from "zod";

test("the bundled adapter delivers confinement to native startup before config discovery", async () => {
  const folder = await mkdtemp(join(tmpdir(), "codex-isolation-startup-"));
  const record = join(folder, "startup.json");
  // Bun acts as the fake native executable: `bun app-server -c ...` runs only
  // this fixture. The installed Codex CLI and its real home are never used.
  await writeFile(
    join(folder, "app-server"),
    `import { writeFileSync } from "node:fs";
writeFileSync(${JSON.stringify(record)}, JSON.stringify(process.argv.slice(2)));
process.exit(1);
`,
  );
  const config = codexExecutionConfig(undefined, "/tools", "win32");
  const adapter = createRequire(import.meta.url).resolve("@agentclientprotocol/codex-acp");
  const child = launch(process.execPath, [adapter], folder, {
    CODEX_PATH: process.execPath,
    CODEX_HOME: folder,
    CODEX_CONFIG: "{}",
    CODEX_STARTUP_CONFIG: JSON.stringify(config),
  });
  const lines = createInterface({ input: child.stdout });
  child.stderr.resume();
  try {
    const reply = once(lines, "line", { signal: AbortSignal.timeout(5000) });
    child.stdin.write(
      JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: { protocolVersion: 2, info: { name: "fixture", version: "1" }, capabilities: {} },
      }) + "\n",
    );
    await reply;
    const argv = z.array(z.string()).parse(JSON.parse(await readFile(record, "utf8")));
    const overrides: string[] = [];
    for (let index = 0; index < argv.length; index += 2) {
      expect(argv[index]).toBe("-c");
      overrides.push(argv[index + 1]!);
    }
    expect(Bun.TOML.parse(overrides.join("\n"))).toEqual(config);
  } finally {
    lines.close();
    await stopProcess(child);
    await rm(folder, { recursive: true, force: true });
  }
});
