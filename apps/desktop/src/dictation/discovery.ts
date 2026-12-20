import { endpointSchema, hexClient, HexError, type HexEndpoint } from "./hex-client.ts";
import { execFile } from "node:child_process";
import { access, readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
import { promisify } from "node:util";

const execute = promisify(execFile);
const directory = () =>
  process.platform === "win32"
    ? join(process.env.APPDATA ?? join(homedir(), "AppData", "Roaming"), "hex")
    : join(homedir(), "Library", "Application Support", "hex");

async function endpoint(): Promise<HexEndpoint | undefined> {
  try {
    const value = endpointSchema.parse(
      JSON.parse(await readFile(join(directory(), "local-api.json"), "utf8")),
    );
    process.kill(value.pid, 0);
    return value;
  } catch {
    return undefined;
  }
}

async function executable() {
  const candidates =
    process.platform === "win32"
      ? [join(directory(), "bin", "hex.com")]
      : [
          "/Applications/Hex.app/Contents/MacOS/hex",
          join(homedir(), "Applications", "Hex.app", "Contents", "MacOS", "hex"),
        ];
  for (const path of (process.env.PATH ?? "").split(delimiter).filter(Boolean))
    candidates.push(join(path, process.platform === "win32" ? "hex.com" : "hex"));
  for (const candidate of candidates) {
    try {
      await access(candidate);
      return candidate;
    } catch {}
  }
  return undefined;
}

export async function hexInstalled() {
  if (process.platform !== "win32" && process.platform !== "darwin") return false;
  return Boolean((await executable()) ?? (await endpoint()));
}

export async function connectHexEndpoint() {
  let found = await endpoint();
  if (!found) {
    const command = await executable();
    if (!command) throw new HexError("Install Hex on this computer to use dictation.");
    try {
      await execute(command, ["start", "--json"], {
        timeout: 20_000,
        windowsHide: true,
        maxBuffer: 1024 * 1024,
      });
    } catch {
      throw new HexError("Could not open Hex. Open it manually and finish setup, then try again.");
    }
    found = await endpoint();
  }
  if (!found) throw new HexError("Hex is not ready. Open Hex and finish setup, then try again.");
  return found;
}

export async function connectHex() {
  const client = hexClient(await connectHexEndpoint());
  await client.ready();
  return client;
}
