import { bundleDaemon } from "@substrate/agent-daemon/build";

import { applicationURL } from "../../src/shell/navigation.ts";
import { backendURL } from "../../src/transport/protocols/bundled-renderer.ts";
import { bundlePreload } from "../preload.js";
import { prepareDevelopmentProtocol } from "./dev-protocol.ts";
import { developmentServices, ensureDevelopmentServices } from "./dev-services.js";
import electron from "electron";
import { fileURLToPath } from "node:url";
import { z } from "zod";

const root = fileURLToPath(new URL("../../../../", import.meta.url));
const desktop = fileURLToPath(new URL("../../", import.meta.url));
const services: ReturnType<typeof Bun.spawn>[] = [];
let windowProcess: ReturnType<typeof Bun.spawn> | undefined;
const state = { stopping: false };

function stop() {
  state.stopping = true;
  windowProcess?.kill();
  for (const service of services) service.kill();
}

process.on("SIGINT", stop);
process.on("SIGTERM", stop);

try {
  await bundlePreload();
  await bundleDaemon(`${desktop}/.runtime`, true);
  const executable = z.string().safeParse(electron);
  if (!executable.success) throw new Error("Electron did not provide an executable path.");
  prepareDevelopmentProtocol(executable.data);
  await ensureDevelopmentServices(
    developmentServices(applicationURL, backendURL(process.env.SUBSTRATE_API_URL, false)),
    (service) => {
      console.log(`Starting the ${service.name} server at ${service.url}.`);
      const child = Bun.spawn([process.execPath, "run", "--no-orphans", service.script], {
        cwd: root,
        stdout: "inherit",
        stderr: "inherit",
      });
      services.push(child);
      return child;
    },
    () => state.stopping,
  );
  if (!state.stopping) {
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    // Electron's Node entry returns its executable path, not its declared API namespace.
    windowProcess = Bun.spawn(
      [executable.data, fileURLToPath(new URL("../../src/main.ts", import.meta.url))],
      {
        cwd: desktop,
        env,
        stdout: "inherit",
        stderr: "inherit",
      },
    );
    process.exitCode = await windowProcess.exited;
  }
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  stop();
  await Promise.all(services.map((service) => service.exited));
}
