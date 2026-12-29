import { spawn } from "node:child_process";
import { lstat, readFile } from "node:fs/promises";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { z } from "zod";

/** Read without creating an ID: a fresh installation must never enter the migration flow. */
export async function readLegacyInstallation(directory: string) {
  try {
    const parsed = z
      .uuid()
      .safeParse((await readFile(join(directory, "installation-id"), "utf8")).trim());
    return parsed.success ? parsed.data : null;
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return null;
    throw error;
  }
}

export async function legacyAccountDirectory(userData: string, accountKey: string) {
  const accounts = join(userData, "accounts");
  const directory = join(accounts, accountKey);
  try {
    for (const path of [accounts, directory]) {
      const entry = await lstat(path);
      if (entry.isSymbolicLink() || !entry.isDirectory())
        throw new Error("Invalid legacy account directory.");
    }
    return directory;
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return undefined;
    throw error;
  }
}

// Only the child we spawned for this import can request decryption. Never persist
// plaintext in the pairing file or include a child's output in an error.
export async function runLegacyImport(
  executable: string,
  args: string[],
  decrypt: (ciphertext: Buffer) => string,
) {
  const child = spawn(executable, args, {
    windowsHide: true,
    stdio: ["pipe", "pipe", "ignore"],
    timeout: 300_000,
  });
  const closed = new Promise<boolean>((resolve) => {
    child.once("error", () => resolve(false));
    child.once("close", (code) => resolve(code === 0));
  });
  child.stdin.on("error", () => child.kill());
  try {
    let result: string | undefined;
    for await (const line of createInterface({ input: child.stdout })) {
      // The CLI can also print diagnostics during a long import.
      if (!line.startsWith("{")) continue;
      const message = z
        .union([z.strictObject({ decrypt: z.base64() }), z.object({ installationId: z.string() })])
        .safeParse(JSON.parse(line));
      if (!message.success) continue;
      if ("installationId" in message.data) {
        result = line;
        continue;
      }
      const plaintext = decrypt(Buffer.from(message.data.decrypt, "base64"));
      child.stdin.write(`${JSON.stringify({ plaintext })}\n`);
    }
    if ((await closed) && result) return result;
  } catch {
    child.kill();
    await closed;
  }
  throw new Error("Could not migrate this account's local device data.");
}
