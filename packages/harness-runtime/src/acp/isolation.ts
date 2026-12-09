import type { HarnessKind } from "@substrate/contracts/harness-runtime";

import { HarnessError } from "../errors.ts";
import { safePath } from "../paths.ts";
import type { AcpLaunch } from "./api.ts";
import { join } from "node:path";

export const executionProfile = "managed-workspace";
export const executionMode = `permission-profile:${executionProfile}`;

/**
 * These backends must supply execution confinement, not just permission prompts.
 * Do not start a personal OpenCode service to bootstrap an unsupported backend.
 */
export function requireExecutionIsolation(harness: HarnessKind) {
  if (harness === "codex") return;
  if (harness === "opencode")
    throw new HarnessError(
      "unsupported-capability",
      "OpenCode execution isolation requires an app-owned SDK adapter. The personal OpenCode service will not be started or used.",
    );
  throw new HarnessError(
    "unsupported-capability",
    "Claude execution isolation requires sandbox-backed replacement tools. Native tools cannot be enabled until that backend is available.",
  );
}

/** CLI overrides are authoritative; workspace config must not select full access. */
export function codexExecutionConfig(
  scratch: string | undefined,
  path: string,
  platform: NodeJS.Platform = process.platform,
) {
  const filesystem = {
    ":root": "deny",
    ":minimal": "read",
    ":tmpdir": "deny",
    ":slash_tmp": "deny",
  };
  if (scratch) Object.assign(filesystem, { [scratch]: "write" });
  const environment = { PATH: path };
  for (const key of ["SystemRoot", "WINDIR", "COMSPEC", "PATHEXT"]) {
    const value = process.env[key];
    if (value) Object.assign(environment, { [key]: value });
  }
  if (scratch)
    Object.assign(environment, {
      HOME: scratch,
      USERPROFILE: scratch,
      TMPDIR: scratch,
      TEMP: scratch,
      TMP: scratch,
    });
  const config = {
    default_permissions: executionProfile,
    permissions: {
      [executionProfile]: {
        description: "Workspace files and private scratch only.",
        extends: ":workspace",
        filesystem,
        // Deliberately allow normal networking; this is not an egress firewall.
        network: { enabled: true },
      },
    },
    approval_policy: {
      granular: {
        sandbox_approval: false,
        request_permissions: false,
        rules: true,
        mcp_elicitations: true,
        skill_approval: true,
      },
    },
    approvals_reviewer: "user",
    allow_login_shell: false,
    features: {
      hooks: false,
      shell_snapshot: false,
      use_legacy_landlock: false,
      code_mode: { enabled: false },
    },
    shell_environment_policy: {
      inherit: "none",
      set: environment,
    },
  };
  const native: typeof config & { windows?: { sandbox: string } } = config;
  if (platform === "win32") native.windows = { sandbox: "mxc" };
  return native;
}

export async function isolatedCodexLaunch(launch: AcpLaunch, folder?: string): Promise<AcpLaunch> {
  requireExecutionIsolation(launch.harness);
  const scratch = folder ? await safePath(folder, join(".harness-scratch"), true) : undefined;
  const config = JSON.stringify(
    codexExecutionConfig(scratch, launch.env?.PATH ?? process.env.PATH ?? ""),
  );
  return {
    ...launch,
    env: {
      ...launch.env,
      // The pinned ACP adapter patch forwards these as app-server CLI -c
      // overrides, before config/read and permission-profile discovery.
      CODEX_STARTUP_CONFIG: config,
      CODEX_CONFIG: config,
    },
  };
}
