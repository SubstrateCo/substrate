import { stopLocalService } from "./local-shutdown.ts";
import {
  launchdTemplate,
  systemdTemplate,
  windowsTaskTemplate,
  type ServiceConfiguration,
} from "./templates.ts";
import { execFile } from "node:child_process";
import { lstat, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";

const execute = promisify(execFile);
export type ServiceRunner = (
  file: "launchctl" | "systemctl" | "powershell.exe" | "schtasks.exe",
  args: string[],
  options?: { windowsHide: boolean; env?: NodeJS.ProcessEnv | undefined },
) => Promise<{ stdout: string }>;

async function hasDefinition(path: string) {
  try {
    await lstat(path);
    return true;
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return false;
    throw error;
  }
}

async function matchesDefinition(path: string, definition: string) {
  return (await lstat(path)).isFile() && (await readFile(path, "utf8")) === definition;
}

const scheduler = `
  $ErrorActionPreference = 'Stop'
  $scheduler = New-Object -ComObject Schedule.Service
  $scheduler.Connect()
  $folder = $scheduler.GetFolder('\\')
`;

export type ServiceAction = "install" | "create" | "uninstall" | "status" | "presence";
export async function manageService(
  action: ServiceAction,
  config: ServiceConfiguration,
  platform = process.platform,
  run: ServiceRunner = (file, args, options) => execute(file, args, options ?? {}),
  home = homedir(),
) {
  const flag = action === "create" ? "wx" : "w";
  const start = async (launch: () => ReturnType<ServiceRunner>, rollback: () => Promise<void>) => {
    try {
      await launch();
    } catch (error) {
      if (action === "create") {
        try {
          await rollback();
        } catch (cleanupError) {
          throw new AggregateError([error, cleanupError], "Service startup and rollback failed.");
        }
      }
      throw error;
    }
  };
  if (platform === "darwin") {
    const path = join(home, "Library", "LaunchAgents", "com.substrate.agent-device.plist");
    if (action === "presence") {
      if (await hasDefinition(path)) return "installed";
      const { stdout } = await run("launchctl", ["list"]);
      const [header, ...jobs] = stdout.trim().split(/\r?\n/);
      if (!header || !/^PID\s+Status\s+Label$/.test(header))
        throw new Error("Unexpected launchctl response.");
      for (const job of jobs) {
        const match = /^(-|\d+)\s+(-?\d+)\s+(.+)$/.exec(job);
        if (!match) throw new Error("Unexpected launchctl job.");
        if (match[3] === "com.substrate.agent-device") return "installed";
      }
      return "absent";
    }
    const domain = `gui/${process.getuid!()}`;
    if (action === "status")
      return (await run("launchctl", ["print", `${domain}/com.substrate.agent-device`])).stdout;
    if (action === "uninstall") {
      await run("launchctl", ["bootout", `${domain}/com.substrate.agent-device`]);
      await rm(path, { force: true });
      return "Service removed.";
    }
    await mkdir(dirname(path), { recursive: true });
    const definition = launchdTemplate(config);
    await writeFile(path, definition, { mode: 0o600, flag });
    await start(
      () => run("launchctl", ["bootstrap", domain, path]),
      async () => {
        if (await matchesDefinition(path, definition)) await rm(path);
      },
    );
  } else if (platform === "linux") {
    const path = join(home, ".config", "systemd", "user", "substrate-device.service");
    if (action === "presence") {
      if (await hasDefinition(path)) return "installed";
      const { stdout } = await run("systemctl", [
        "--user",
        "show",
        "--property=LoadState,ActiveState",
        "substrate-device.service",
      ]);
      const fields = stdout.trim().split(/\r?\n/);
      if (fields.includes("LoadState=loaded") || fields.includes("LoadState=masked"))
        return "installed";
      if (
        fields.length === 2 &&
        fields.includes("LoadState=not-found") &&
        fields.includes("ActiveState=inactive")
      )
        return "absent";
      throw new Error("Could not determine systemd service presence.");
    }
    if (action === "status")
      return (await run("systemctl", ["--user", "status", "substrate-device.service"])).stdout;
    if (action === "uninstall") {
      await run("systemctl", ["--user", "disable", "--now", "substrate-device.service"]);
      await rm(path, { force: true });
      await run("systemctl", ["--user", "daemon-reload"]);
      return "Service removed.";
    }
    await mkdir(dirname(path), { recursive: true });
    const definition = systemdTemplate(config);
    await writeFile(path, definition, { mode: 0o600, flag });
    let enabling = false;
    await start(
      async () => {
        await run("systemctl", ["--user", "daemon-reload"]);
        enabling = true;
        return run("systemctl", ["--user", "enable", "--now", "substrate-device.service"]);
      },
      async () => {
        if (!(await matchesDefinition(path, definition))) return;
        try {
          if (enabling)
            await run("systemctl", ["--user", "disable", "--now", "substrate-device.service"]);
        } finally {
          if (await matchesDefinition(path, definition)) {
            await rm(path);
            await run("systemctl", ["--user", "daemon-reload"]);
          }
        }
      },
    );
  } else if (platform === "win32") {
    const name = "Substrate Agent Device";
    const task = (script: string, env?: NodeJS.ProcessEnv) =>
      run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", scheduler + script], {
        windowsHide: true,
        env,
      });
    if (action === "presence") {
      const { stdout } = await task(`
        try {
          $registered = $folder.GetTask('${name}')
          if ($null -eq $registered) { throw 'No task result.' }
          'installed'
        } catch {
          $_.Exception.GetBaseException().HResult.ToString('X8')
        }
      `);
      const result = stdout.trim();
      if (result === "installed") return "installed";
      if (result === "80070002") return "absent";
      throw new Error(`Could not query the scheduled task: ${result}`);
    }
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
      if (action === "create") {
        await task(
          `
            $definition = $scheduler.NewTask(0)
            $definition.XmlText = [System.IO.File]::ReadAllText($env:SUBSTRATE_TASK_XML)
            $definition.RegistrationInfo.Source = $env:SUBSTRATE_TASK_XML
            $xml = $definition.XmlText
            $user = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
            $TASK_CREATE = 2
            $TASK_LOGON_INTERACTIVE_TOKEN = 3
            $null = $folder.RegisterTask('${name}', $xml, $TASK_CREATE, $user, $null, $TASK_LOGON_INTERACTIVE_TOKEN, $null)
          `,
          { ...process.env, SUBSTRATE_TASK_XML: path },
        );
      } else {
        await run("schtasks.exe", ["/Create", "/TN", name, "/XML", path, "/F"], {
          windowsHide: true,
        });
      }
      await start(
        () => run("schtasks.exe", ["/Run", "/TN", name], { windowsHide: true }),
        async () => {
          await task(
            `
              $registered = $folder.GetTask('${name}')
              if ($registered.Definition.RegistrationInfo.Source -ceq $env:SUBSTRATE_TASK_XML) {
                $folder.DeleteTask('${name}', 0)
              }
            `,
            { ...process.env, SUBSTRATE_TASK_XML: path },
          );
        },
      );
    } finally {
      await rm(path, { force: true });
    }
  } else throw new Error("Unsupported service platform.");
  return "Service installed.";
}
