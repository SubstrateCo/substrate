import { harnessInstructionsFiles, type HarnessKind } from "@substrate/contracts/harness-runtime";

import { createAcpAdapter } from "./acp/adapter.ts";
import type { AcpPrefixChannel } from "./acp/api.ts";
import type { AcpDiagnosticLog } from "./acp/connection/diagnostics.ts";
import { sandboxAcpProcess } from "./acp/connection/sandbox.ts";
import { requireAgent } from "./acp/detect/detect.ts";
import { acpManifest } from "./acp/detect/manifest.ts";
import { v1Driver } from "./acp/v1/driver.ts";
import type { AdapterContext, NativeAdapter } from "./adapters/types.ts";
import { prefixFilePath } from "./agent-folder/prefix-files.ts";
import { safePath } from "./paths.ts";
import { writeFile, rename, unlink, utimes } from "node:fs/promises";
import { join } from "node:path";

export interface HarnessDefinition {
  instructions: string;
  skills: string;
  prefixChannel: AcpPrefixChannel;
  managedEnvironment?: (folder: string, prefixFile?: string) => Record<string, string>;
}

export const harnessDefinitions = {
  opencode: {
    instructions: harnessInstructionsFiles.opencode,
    skills: ".opencode/skills",
    prefixChannel: acpManifest.opencode.prefixChannel,
    // opencode 2.4.1 reads neither instructions nor skills from ACP additionalDirectories. It
    // merges OPENCODE_CONFIG_CONTENT over its config files; `instructions` and `skills` take
    // absolute paths (opencode.ai/docs/instructions, opencode.ai/docs/skills).
    managedEnvironment: (folder, prefixFile) => ({
      OPENCODE_CONFIG_CONTENT: JSON.stringify({
        instructions: [
          ...(prefixFile ? [prefixFile] : []),
          join(folder, harnessInstructionsFiles.opencode),
        ],
        skills: [join(folder, ".opencode", "skills")],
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
) {
  const definition: HarnessDefinition = harnessDefinitions[harness];
  let prefixFile: string | undefined;
  if (definition.prefixChannel === "instructions") {
    // Immutable prefix files keep concurrent sessions' policy and memory separate in one cwd.
    // A file pruned while no session used it is written again here.
    prefixFile = await safePath(folder, prefixFilePath(prefix), false, true);
    // A reused file becomes young again, so a prune keeps it while this session opens.
    const now = new Date();
    const reused = await utimes(prefixFile, now, now).then(
      () => true,
      (error: NodeJS.ErrnoException) => {
        if (error.code !== "ENOENT") throw error;
        return false;
      },
    );
    if (!reused) {
      const temporary = `${prefixFile}.${crypto.randomUUID()}.tmp`;
      try {
        await writeFile(temporary, prefix, { mode: 0o600 });
        await rename(temporary, prefixFile);
      } finally {
        await unlink(temporary).catch(() => {});
      }
    }
  }
  return definition.managedEnvironment?.(folder, prefixFile);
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
  return createAcpAdapter(
    {
      log: context.log ?? log,
      launch,
      prefixChannel: definition.prefixChannel,
      prefix,
      resumeId,
      context,
      launchEnvironment: await prepareHarnessEnvironment(
        harness,
        context.managedDirectory || context.directory,
        prefix,
      ),
    },
    {
      spawn: sandboxAcpProcess(context.managedDirectory || context.directory, context.model),
      // OpenCode 2.4.3 documents ACP v1. The v2 SDK rejects its response before
      // version negotiation can inspect it (opencode.ai/docs/acp#transport).
      drivers: harness === "opencode" ? [v1Driver] : undefined,
    },
  );
}
