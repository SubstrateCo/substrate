import type { HarnessKind } from "@substrate/contracts/harness-runtime";

import { parseVersion } from "../acp/detect/detect.ts";
import { findCommands } from "../process/process.ts";
import { access } from "node:fs/promises";
import { win32 } from "node:path";
import { z } from "zod";

/**
 * How a vendor installs its CLI. Scripts are the vendor's documented one-liners, run unchanged:
 * shell in bash on macOS and Linux, powershell in Windows PowerShell.
 */
type InstallStep =
  | { kind: "shell"; script: string }
  | { kind: "powershell"; script: string }
  | { kind: "winget"; args: string[] };

export interface HarnessInstallSpec {
  docsUrl: string;
  install: { unix?: InstallStep; win32?: InstallStep };
  /** Arguments of the CLI's own update command. It picks the right method for its install. */
  updateArgs: string[];
  /** Keeps the vendor installer from prompting; Substrate gives it no input. */
  env?: Record<string, string>;
  /** Where the CLI itself reads its latest version. */
  latest: { url: string; parse(body: string): string | undefined };
}

/** A program run with arguments and no shell. display is what the user approves. */
export interface ResolvedCommand {
  command: string;
  args: string[];
  display: string;
  env?: Record<string, string>;
}

function readJson<T>(body: string, schema: z.ZodType<T>): T | undefined {
  try {
    return schema.safeParse(JSON.parse(body)).data;
  } catch {
    return undefined;
  }
}

const codexRelease = z.object({ tag_name: z.string() });
const opencodeRelease = z.object({ version: z.string() });

export const installCatalog = {
  // https://code.claude.com/docs/en/setup
  claude: {
    docsUrl: "https://code.claude.com/docs/en/setup",
    install: {
      unix: { kind: "shell", script: "curl -fsSL https://claude.ai/install.sh | bash" },
      win32: { kind: "powershell", script: "irm https://claude.ai/install.ps1 | iex" },
    },
    updateArgs: ["update"],
    // install.sh reads this channel file; it holds only the version, as "2.1.336".
    latest: {
      url: "https://downloads.claude.ai/claude-code-releases/latest",
      parse: (body) => parseVersion(body.trim()),
    },
  },
  // https://developers.openai.com/codex/cli
  codex: {
    docsUrl: "https://developers.openai.com/codex/cli",
    install: {
      unix: { kind: "shell", script: "curl -fsSL https://chatgpt.com/codex/install.sh | sh" },
      win32: { kind: "powershell", script: "irm https://chatgpt.com/codex/install.ps1 | iex" },
    },
    updateArgs: ["update"],
    env: { CODEX_NON_INTERACTIVE: "1" },
    // The installers' release channel, as GitHub release JSON: tag_name "rust-v0.173.0".
    latest: {
      url: "https://releases.openai.com/codex/channels/latest",
      parse: (body) => parseVersion(readJson(body, codexRelease)?.tag_name ?? ""),
    },
  },
  // https://opencode.ai/docs. OpenCode has no PowerShell installer; its updater supports WinGet.
  opencode: {
    docsUrl: "https://opencode.ai/docs",
    install: {
      unix: { kind: "shell", script: "curl -fsSL https://opencode.ai/v2/install | bash" },
      win32: {
        kind: "winget",
        args: [
          "install",
          "--id",
          "Anomaly.OpenCode",
          "--exact",
          "--source",
          "winget",
          "--scope",
          "user",
          "--accept-package-agreements",
          "--accept-source-agreements",
          "--disable-interactivity",
        ],
      },
    },
    updateArgs: ["upgrade"],
    // The URL opencode upgrade reads: {"version":"2.4.4",...}.
    latest: {
      url: "https://opencode.ai/update/api/latest/cli/npm",
      parse: (body) => parseVersion(readJson(body, opencodeRelease)?.version ?? ""),
    },
  },
} as const satisfies Record<HarnessKind, HarnessInstallSpec>;

export interface InstallEnvironment {
  platform: NodeJS.Platform;
  env: Record<string, string | undefined>;
  path: string;
}

async function exists(path: string) {
  return access(path).then(
    () => true,
    () => false,
  );
}

/** The install command for this device, or undefined when a program it needs is missing. */
export async function resolveInstall(
  harness: HarnessKind,
  environment: InstallEnvironment,
): Promise<ResolvedCommand | undefined> {
  const spec: HarnessInstallSpec = installCatalog[harness];
  const windows = environment.platform === "win32";
  const step = windows ? spec.install.win32 : spec.install.unix;
  if (!step) return undefined;
  const env = spec.env ? { ...spec.env } : undefined;
  switch (step.kind) {
    case "shell": {
      if (windows) return undefined;
      const [bash] = await findCommands("bash", environment.path);
      const [curl] = await findCommands("curl", environment.path);
      if (!bash || !curl) return undefined;
      return { command: bash, args: ["-c", step.script], display: step.script, env };
    }
    case "powershell": {
      if (!windows) return undefined;
      const root = environment.env.SystemRoot ?? environment.env.WINDIR ?? "C:\\Windows";
      return {
        command: win32.join(root, "System32", "WindowsPowerShell", "v1.0", "powershell.exe"),
        args: [
          "-NoProfile",
          "-NonInteractive",
          "-ExecutionPolicy",
          "Bypass",
          "-Command",
          step.script,
        ],
        display: step.script,
        env,
      };
    }
    case "winget": {
      const localAppData = environment.env.LOCALAPPDATA;
      if (!windows || !localAppData) return undefined;
      // An app execution alias: it runs, but realpath fails on it, so PATH lookup misses it.
      const winget = win32.join(localAppData, "Microsoft", "WindowsApps", "winget.exe");
      if (!(await exists(winget))) return undefined;
      return {
        command: winget,
        args: [...step.args],
        display: `winget ${step.args.join(" ")}`,
        env,
      };
    }
  }
}

/** The CLI's own update command. */
export function resolveUpdate(harness: HarnessKind, cli: string): ResolvedCommand {
  const spec: HarnessInstallSpec = installCatalog[harness];
  const name = win32.basename(cli).replace(/\.(exe|com)$/i, "");
  return {
    command: cli,
    args: [...spec.updateArgs],
    display: [name, ...spec.updateArgs].join(" "),
    env: spec.env ? { ...spec.env } : undefined,
  };
}
