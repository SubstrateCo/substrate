import { harnessInstructionsFiles, type HarnessKind } from "@substrate/contracts/harness-runtime";

import type { AcpPrefixChannel } from "./acp/api.ts";
import { requireAgent } from "./acp/detect.ts";
import type { AcpDiagnosticLog } from "./acp/diagnostics.ts";
import { connectAcpAdapter } from "./acp/index.ts";
import { acpManifest } from "./acp/manifest.ts";
import type { AdapterContext, NativeAdapter } from "./adapters/types.ts";
import { prepareOpenCodeTools } from "./opencode-tools.ts";
import { safePath, readOptional } from "./paths.ts";
import { createHash } from "node:crypto";
import { writeFile, rename, unlink } from "node:fs/promises";
import { join } from "node:path";

export interface HarnessDefinition {
  instructions: string;
  skills: string;
  prefixChannel: AcpPrefixChannel;
  managedEnvironment?: (
    folder: string,
    prefixFile?: string,
    preloadPlugin?: string,
  ) => Record<string, string>;
}

export const harnessDefinitions = {
  opencode: {
    instructions: harnessInstructionsFiles.opencode,
    skills: ".opencode/skills",
    prefixChannel: acpManifest.opencode.prefixChannel,
    // opencode 2.4.1 reads neither instructions nor skills from ACP additionalDirectories. It
    // merges OPENCODE_CONFIG_CONTENT over its config files; `instructions` and `skills` take
    // absolute paths (opencode.ai/docs/instructions, opencode.ai/docs/skills).
    managedEnvironment: (folder, prefixFile, preloadPlugin) => ({
      OPENCODE_CONFIG_CONTENT: JSON.stringify({
        instructions: [
          ...(prefixFile ? [prefixFile] : []),
          join(folder, harnessInstructionsFiles.opencode),
        ],
        skills: [join(folder, ".opencode", "skills")],
        plugins: preloadPlugin ? [preloadPlugin] : undefined,
      }),
    }),
  },
  claude: {
    instructions: harnessInstructionsFiles.claude,
    skills: ".claude/skills",
    prefixChannel: acpManifest.claude.prefixChannel,
  },
  codex: {
    instructions: harnessInstructionsFiles.codex,
    skills: ".agents/skills",
    prefixChannel: acpManifest.codex.prefixChannel,
  },
} satisfies Record<HarnessKind, HarnessDefinition>;

export async function prepareHarnessEnvironment(
  harness: HarnessKind,
  folder: string,
  prefix: string,
  preloadTools: readonly string[] = [],
) {
  const definition: HarnessDefinition = harnessDefinitions[harness];
  let prefixFile: string | undefined;
  if (definition.prefixChannel === "instructions") {
    // Immutable prefix files keep concurrent sessions' policy and memory separate in one cwd.
    const hash = createHash("sha256").update(prefix).digest("hex");
    prefixFile = await safePath(folder, `.substrate/prefixes/${hash}.md`, false, true);
    if ((await readOptional(prefixFile)) === undefined) {
      const temporary = `${prefixFile}.${crypto.randomUUID()}.tmp`;
      try {
        await writeFile(temporary, prefix, { mode: 0o600 });
        await rename(temporary, prefixFile);
      } finally {
        await unlink(temporary).catch(() => {});
      }
    }
  }
  const preloadPlugin =
    harness === "opencode" && preloadTools.length
      ? await prepareOpenCodeTools(folder, preloadTools)
      : undefined;
  return definition.managedEnvironment?.(folder, prefixFile, preloadPlugin);
}

export async function connectHarness(
  harness: HarnessKind,
  context: AdapterContext,
  prefix: string,
  resumeId?: string,
  log?: AcpDiagnosticLog,
): Promise<NativeAdapter> {
  const launch = await requireAgent(harness);
  const definition: HarnessDefinition = harnessDefinitions[harness];
  const endpoint = context.lease?.endpoint;
  return connectAcpAdapter({
    log,
    launch,
    prefixChannel: definition.prefixChannel,
    prefix,
    resumeId,
    context,
    launchEnvironment: await prepareHarnessEnvironment(
      harness,
      context.managedDirectory || context.directory,
      prefix,
      endpoint?.tools.flatMap((name) =>
        endpoint.config(name)._meta?.["anthropic/alwaysLoad"]
          ? [`${endpoint.server.name}_${name}`.replace(/[^a-zA-Z0-9_-]/g, "_")]
          : [],
      ),
    ),
  });
}
