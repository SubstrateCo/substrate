import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, unlink } from "node:fs/promises";
import { join } from "node:path";

async function digest(path: string) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}

/** NSIS copies the download to installer.exe, the base for the next differential update. */
export async function removeInstalledDownload(cache: string) {
  const base = join(cache, "installer.exe");
  const pending = join(cache, "pending", "Substrate-Setup.exe");
  const [installed, download] = await Promise.all([lstat(base), lstat(pending)]);
  if (!installed.isFile() || !download.isFile() || installed.size !== download.size) return;
  if ((await digest(base)) !== (await digest(pending))) return;
  await unlink(pending);
}
