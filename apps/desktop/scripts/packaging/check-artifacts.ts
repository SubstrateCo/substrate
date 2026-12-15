import manifest from "../../package.json" with { type: "json" };
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

// Run after packaging, for test installers and production releases alike.
const arch = process.argv[2];
if (arch !== "arm64" && arch !== "x64") throw new Error("Expected arm64 or x64.");
const directory = fileURLToPath(new URL("../../release/", import.meta.url));
const app = join(directory, arch === "arm64" ? "mac-arm64" : "mac", "Substrate.app");
const channel = arch === "arm64" ? "latest" : "latest-x64";
const nativeArch = arch === "arm64" ? "arm64" : "x86_64";
const metadata = z
  .object({
    version: z.literal(manifest.version),
    files: z.array(z.object({ url: z.string(), sha512: z.string() })),
  })
  .parse(Bun.YAML.parse(await Bun.file(join(directory, `${channel}-mac.yml`)).text()));
for (const extension of ["dmg", "zip"]) {
  const name = `Substrate-mac-${arch}.${extension}`;
  const info = metadata.files.find((file) => file.url === name);
  const bytes = await Bun.file(join(directory, name)).arrayBuffer();
  if (!info || createHash("sha512").update(Buffer.from(bytes)).digest("base64") !== info.sha512)
    throw new Error(`Missing or incorrect update metadata for ${name}.`);
}
const updateConfig = z
  .object({ channel: z.string().optional() })
  .parse(Bun.YAML.parse(await Bun.file(join(app, "Contents/Resources/app-update.yml")).text()));
if ((updateConfig.channel ?? "latest") !== channel)
  throw new Error("The installed app would read the wrong update feed.");

// Check every shipped Mach-O, including helpers, frameworks and native dependencies.
let checked = 0;
for await (const path of new Bun.Glob("**/*").scan({ cwd: app, absolute: true, onlyFiles: true })) {
  if (!execFileSync("file", ["-b", path], { encoding: "utf8" }).includes("Mach-O")) continue;
  execFileSync("lipo", [path, "-verify_arch", nativeArch], { stdio: "inherit" });
  checked++;
}
if (!checked) throw new Error("No native binaries were checked.");
execFileSync("codesign", ["--verify", "--deep", "--strict", app], { stdio: "inherit" });
console.log(`Verified ${arch} DMG/ZIP checksums, update channel and ${checked} native binaries.`);
