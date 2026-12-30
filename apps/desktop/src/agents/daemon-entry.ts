import { fileURLToPath } from "node:url";

export function daemonEntry(main: string, packaged: boolean) {
  const file = packaged ? "./agent-daemon.mjs" : "../.runtime/agent-daemon.mjs";
  const path = fileURLToPath(new URL(file, main));
  return packaged
    ? path.replace(
        /([\\/])app\.asar([\\/])agent-daemon\.mjs$/,
        "$1app.asar.unpacked$2agent-daemon.mjs",
      )
    : path;
}
