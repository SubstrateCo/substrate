import { HarnessError } from "../../errors.ts";
import { readOptional, safePath } from "../../paths.ts";
import type { SandboxLaunch } from "../../sandbox/policy.ts";
import { startSandbox } from "../../sandbox/process.ts";
import type { AcpLaunch } from "../api.ts";
import { exportCredentials } from "./credential-export.ts";
import { createHash, randomUUID } from "node:crypto";
import { rename, unlink, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

async function writeCredential(root: string, path: string, text: string) {
  const destination = await safePath(root, path, false, true);
  const temp = await safePath(root, `${path}.${randomUUID()}.tmp`, false, true);
  try {
    await writeFile(temp, text, { mode: 0o600, flag: "wx" });
    await rename(temp, destination);
  } finally {
    await unlink(temp).catch(() => {});
  }
}

/** Only native credentials cross over. Histories, settings, plugins and databases do not. */
export async function syncSandboxCredentials(
  agent: AcpLaunch,
  launch: SandboxLaunch,
  model?: string,
) {
  const root = launch.stateDirectory;
  let credential: string | undefined;
  let destination: string | undefined;
  if (agent.harness === "codex") {
    credential = await readOptional(
      join(process.env.CODEX_HOME ?? join(homedir(), ".codex"), "auth.json"),
    );
    destination = join("codex", "auth.json");
  } else if (agent.harness === "claude") {
    credential = await readOptional(
      join(process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude"), ".credentials.json"),
    );
    if (!credential && process.platform === "darwin" && !process.env.CLAUDE_CONFIG_DIR) {
      // Native default Claude sign-in uses this Keychain service. The agent
      // receives a credential snapshot, not access to the host Keychain.
      credential = await exportCredentials("/usr/bin/security", [
        "find-generic-password",
        "-s",
        "Claude Code-credentials",
        "-w",
      ]).catch(() => undefined);
    }
    destination = join("claude", ".credentials.json");
  } else {
    credential = await exportCredentials(agent.command, [
      "--standalone",
      "auth",
      "export",
      ...(model ? [model.split("/")[0]!] : []),
    ]);
  }
  const version = createHash("sha256")
    .update(credential ?? "")
    .digest("hex");
  const marker = `${agent.harness}-credential-source`;
  const previous = await readOptional(await safePath(root, marker));
  if (
    previous === version &&
    (!destination || (await readOptional(await safePath(root, destination))) !== undefined)
  )
    return;
  if (credential !== undefined) {
    try {
      JSON.parse(credential);
    } catch {
      throw new HarnessError(
        "native-auth-required",
        "The native CLI credential export is invalid.",
      );
    }
  }
  if (destination) {
    if (credential === undefined)
      await unlink(await safePath(root, destination)).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== "ENOENT") throw error;
      });
    else await writeCredential(root, destination, credential);
  } else if (credential !== undefined) {
    // Import credentials using OpenCode's supported API, into a private state
    // store. The host's OpenCode database is never mapped, copied or edited.
    const importer = await startSandbox({
      ...launch,
      command: agent.command,
      args: ["--standalone", "auth", "import"],
    });
    const writer = importer.transport.output.getWriter();
    const output = importer.transport.input.pipeTo(new WritableStream({ write() {} }));
    void output.catch(() => {});
    // OpenCode's standalone auth CLI can keep its private server alive after
    // printing this committed-import receipt. Do not wait for those watchers.
    let confirmation = "";
    const imported = new Promise<"imported">((resolve) => {
      importer.stderr.on("data", (chunk: Buffer) => {
        confirmation = (confirmation + chunk.toString("utf8")).slice(-4096);
        if (/(?:^|\n)Imported \d+ credentials(?:\r?\n|$)/.test(confirmation)) resolve("imported");
      });
    });
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await writer.write(new TextEncoder().encode(credential));
      await writer.close();
      const completed = await Promise.race([
        importer.completion,
        imported,
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () =>
              reject(new HarnessError("process-timeout", "Isolated credential import timed out.")),
            30_000,
          );
        }),
      ]);
      if (completed !== "imported" && completed.exitCode !== 0)
        throw new HarnessError(
          "native-auth-required",
          "Cannot import credentials into the isolated CLI.",
        );
    } finally {
      clearTimeout(timer);
      await importer.stop();
      await output.catch(() => {});
    }
  }
  await writeCredential(root, marker, version);
}
