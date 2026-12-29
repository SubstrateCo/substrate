import { stopLocalService } from "./local-shutdown.ts";
import {
  launchdTemplate,
  systemdTemplate,
  windowsTaskTemplate,
  type ServiceConfiguration,
} from "./templates.ts";
import { execFile } from "node:child_process";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
export type ServiceAction = "install" | "uninstall" | "status";
export async function manageService(
  action: ServiceAction,
  config: ServiceConfiguration,
  platform = process.platform,
) {
  if (platform === "darwin") {
    const path = join(homedir(), "Library", "LaunchAgents", "com.substrate.agent-device.plist");
    const domain = `gui/${process.getuid!()}`;
    if (action === "status")
      return (await run("launchctl", ["print", `${domain}/com.substrate.agent-device`])).stdout;
    if (action === "uninstall") {
      await run("launchctl", ["bootout", `${domain}/com.substrate.agent-device`]);
      await rm(path, { force: true });
      return "Service removed.";
    }
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, launchdTemplate(config), { mode: 0o600 });
    await run("launchctl", ["bootstrap", domain, path]);
  } else if (platform === "linux") {
    const path = join(homedir(), ".config", "systemd", "user", "substrate-device.service");
    if (action === "status")
      return (await run("systemctl", ["--user", "status", "substrate-device.service"])).stdout;
    if (action === "uninstall") {
      await run("systemctl", ["--user", "disable", "--now", "substrate-device.service"]);
      await rm(path, { force: true });
      await run("systemctl", ["--user", "daemon-reload"]);
      return "Service removed.";
    }
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, systemdTemplate(config), { mode: 0o600 });
    await run("systemctl", ["--user", "daemon-reload"]);
    await run("systemctl", ["--user", "enable", "--now", "substrate-device.service"]);
  } else if (platform === "win32") {
    const name = "Substrate Agent Device";
    if (action === "status")
      return (
        await run("schtasks.exe", ["/Query", "/TN", name, "/V", "/FO", "LIST"], {
          windowsHide: true,
        })
      ).stdout;
    if (action === "uninstall") {
      await run("schtasks.exe", ["/Change", "/TN", name, "/DISABLE"], { windowsHide: true });
      await stopLocalService(config);
      await run("schtasks.exe", ["/End", "/TN", name], { windowsHide: true }).catch(
        () => undefined,
      );
      await run("schtasks.exe", ["/Delete", "/TN", name, "/F"], { windowsHide: true });
      return "Service removed.";
    }
    const path = join(config.dataDir, `service-${crypto.randomUUID()}.xml`);
    await mkdir(config.dataDir, { recursive: true, mode: 0o700 });
    try {
      await writeFile(path, Buffer.from(`\ufeff${windowsTaskTemplate(config)}`, "utf16le"), {
        mode: 0o600,
      });
      await run("schtasks.exe", ["/Create", "/TN", name, "/XML", path, "/F"], {
        windowsHide: true,
      });
      await run("schtasks.exe", ["/Run", "/TN", name], { windowsHide: true });
    } finally {
      await rm(path, { force: true });
    }
  } else throw new Error("Unsupported service platform.");
  return "Service installed.";
}
