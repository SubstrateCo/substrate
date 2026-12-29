import { AgentWorkStore } from "@substrate/client-storage/agent-work";
import { harnessConfiguration } from "@substrate/contracts/agent-tools";

import { compiledExecutable } from "../runtime/executable.ts";
import { acquireDataLock } from "../storage/lock.ts";
import { materializeMigrations } from "../storage/migrations.ts";
import { openFileVault } from "../vault/cipher.ts";
import { materializeBundledAdapters } from "../worker/bundled-adapters.ts";
import { createHarnessProcess } from "../worker/harness-process.ts";
import { childProcesses } from "../worker/transport.ts";
import { Effect } from "effect";
import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

/** CI exercises embedded migrations, encryption and the executable's IPC worker dispatch. */
export async function smokeTest() {
  const directory = await mkdtemp(join(tmpdir(), "substrate-device-smoke-"));
  try {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          yield* acquireDataLock(directory);
          yield* Effect.promise(async () => {
            const cipher = await openFileVault(directory);
            if (cipher.decrypt(cipher.encrypt("smoke")) !== "smoke")
              throw new Error("Vault smoke failed.");
            const migrations = await materializeMigrations(directory);
            const store = await AgentWorkStore.open(join(directory, "smoke.sqlite"), migrations);
            try {
              await store.memories.list("smoke", crypto.randomUUID(), undefined, Date.now());
            } finally {
              store.close();
            }
            if (compiledExecutable) {
              const environment = await materializeBundledAdapters(directory);
              if (!environment) throw new Error("Standalone adapters are missing.");
              for (const name of [
                "@agentclientprotocol/claude-agent-acp",
                "@agentclientprotocol/codex-acp",
              ]) {
                const manifest = environment.resolvePackage(name);
                if (!manifest) throw new Error(`Bundled adapter missing: ${name}`);
                const script = join(dirname(manifest), "adapter.mjs");
                const result = await promisify(execFile)(
                  process.execPath,
                  ["__acp-adapter", script, "--version"],
                  { cwd: directory, windowsHide: true, timeout: 30_000 },
                );
                if (!/\b\d+\.\d+\.\d+/.test(result.stdout.trim()))
                  throw new Error(`Adapter did not run: ${name}`);
              }
            }
            const worker = createHarnessProcess(
              childProcesses,
              compiledExecutable
                ? process.execPath
                : fileURLToPath(new URL("../worker/harness-worker.ts", import.meta.url)),
              directory,
              () => {},
              async () => ({ success: true, data: {} }),
              async () => ({ success: true, data: {} }),
            );
            try {
              await worker.request(
                "configure",
                harnessConfiguration({ organizationId: "smoke", agents: [] }),
              );
            } finally {
              await worker.dispose();
            }
          });
        }),
      ),
    );
    console.log("Device smoke passed: vault, SQLite migrations, worker IPC, bundled adapters.");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
