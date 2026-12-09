import type { SandboxLaunch } from "../../sandbox/policy.ts";
import { syncSandboxCredentials } from "./sandbox-credentials.ts";
import { expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, readdir, rm, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("sandbox credentials import only auth, preserve local refresh, and follow native login changes", async () => {
  const root = await mkdtemp(join(tmpdir(), "sandbox-credentials-"));
  const source = join(root, "native");
  const state = join(root, "private");
  const previous = process.env.CODEX_HOME;
  try {
    await mkdir(source);
    await mkdir(state);
    process.env.CODEX_HOME = source;
    await writeFile(join(source, "auth.json"), '{"tokens":{"access_token":"native-one"}}');
    await writeFile(join(source, "config.toml"), "private host configuration");
    await mkdir(join(source, "sessions"));
    const launch: SandboxLaunch = {
      command: "unused",
      args: [],
      cwd: state,
      stateDirectory: state,
      writablePaths: [state],
      readonlyPaths: [],
      environment: {},
    };
    const agent = { harness: "codex" as const, command: "unused", args: [], version: "1" };
    const copied = join(state, "codex", "auth.json");
    await syncSandboxCredentials(agent, launch);
    expect(await readFile(copied, "utf8")).toContain("native-one");
    expect(await readdir(join(state, "codex"))).toEqual(["auth.json"]);

    await writeFile(copied, '{"tokens":{"access_token":"locally-refreshed"}}');
    await syncSandboxCredentials(agent, launch);
    expect(await readFile(copied, "utf8")).toContain("locally-refreshed");

    await writeFile(join(source, "auth.json"), '{"tokens":{"access_token":"native-two"}}');
    await syncSandboxCredentials(agent, launch);
    expect(await readFile(copied, "utf8")).toContain("native-two");

    await unlink(copied);
    await syncSandboxCredentials(agent, launch);
    expect(await readFile(copied, "utf8")).toContain("native-two");

    await unlink(join(source, "auth.json"));
    await syncSandboxCredentials(agent, launch);
    expect(await readdir(join(state, "codex"))).toEqual([]);
  } finally {
    if (previous === undefined) delete process.env.CODEX_HOME;
    else process.env.CODEX_HOME = previous;
    await rm(root, { recursive: true, force: true });
  }
});
