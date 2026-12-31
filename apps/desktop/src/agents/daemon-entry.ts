import { fileURLToPath } from "node:url";

export function daemonEntry(main: string, packaged: boolean) {
  if (packaged) {
    const name = `agent-daemon${process.platform === "win32" ? ".exe" : ""}`;
    const path = fileURLToPath(new URL(`./${name}`, main));
    return path.replace(/([\\/])app\.asar([\\/])/, "$1app.asar.unpacked$2");
  }
  return fileURLToPath(new URL("../.runtime/agent-daemon.mjs", main));
}
