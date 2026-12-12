import { harnessInstructionsFiles, type HarnessKind } from "@substrate/contracts/harness-runtime";

import type { AcpPrefixChannel } from "./acp/api.ts";
import type { AcpDiagnosticLog } from "./acp/connection/diagnostics.ts";
import { requireAgent } from "./acp/detect/detect.ts";
import { acpManifest } from "./acp/detect/manifest.ts";
import { connectAcpAdapter } from "./acp/index.ts";
import type { AdapterContext, NativeAdapter } from "./adapters/types.ts";
import { writeAtomic } from "./agent-folder/atomic-write.ts";
import { prefixFilePath } from "./agent-folder/prefix-files.ts";
import { nativeCall, runLifecycle } from "./native.ts";
import { managedPath } from "./paths.ts";
import { Effect } from "effect";
import { utimes } from "node:fs/promises";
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

const environment = Effect.fnUntraced(function* (
  harness: HarnessKind,
  folder: string,
  prefix: string,
) {
  const definition: HarnessDefinition = harnessDefinitions[harness];
  let prefixFile: string | undefined;
  if (definition.prefixChannel === "instructions") {
    const file = yield* managedPath(folder, prefixFilePath(prefix), false, true);
    prefixFile = file;
    const now = new Date();
    const reused = yield* nativeCall(() =>
      utimes(file, now, now).then(
        () => true,
        (error: NodeJS.ErrnoException) => {
          if (error.code !== "ENOENT") throw error;
          return false;
        },
      ),
    );
    if (!reused) yield* writeAtomic(file, prefix);
  }
  return definition.managedEnvironment?.(folder, prefixFile);
});

export function prepareHarnessEnvironment(...args: Parameters<typeof environment>) {
  return runLifecycle(environment(...args));
}

export async function connectHarness(
  harness: HarnessKind,
  context: AdapterContext,
  prefix: string,
  resumeId?: string,
  log?: AcpDiagnosticLog,
): Promise<NativeAdapter> {
  return runLifecycle(
    Effect.gen(function* () {
      const launch = yield* nativeCall(() => requireAgent(harness));
      const definition: HarnessDefinition = harnessDefinitions[harness];
      const launchEnvironment = yield* environment(
        harness,
        context.managedDirectory || context.directory,
        prefix,
      );
      return yield* nativeCall(() =>
        connectAcpAdapter({
          log: context.log ?? log,
          launch,
          prefixChannel: definition.prefixChannel,
          prefix,
          resumeId,
          context,
          launchEnvironment,
        }),
      );
    }),
  );
}
