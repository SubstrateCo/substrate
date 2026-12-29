import {
  harnessInstructionsFiles,
  harnessSkillFolders,
  type HarnessKind,
} from "@substrate/contracts/harness-runtime";

import type { AcpPrefixChannel } from "./acp/api.ts";
import type { AcpDiagnosticLog } from "./acp/connection/diagnostics.ts";
import { requireAgent, type DetectEnvironment } from "./acp/detect/detect.ts";
import { acpManifest } from "./acp/detect/manifest.ts";
import { connectAcpAdapter } from "./acp/index.ts";
import type { AdapterContext } from "./adapters/types.ts";
import { writeAtomic } from "./agent-folder/atomic-write.ts";
import { prefixFilePath } from "./agent-folder/prefix-files.ts";
import { prepareClaudeBridge } from "./agent-folder/shared-layout.ts";
import { nativeCall } from "./native.ts";
import { managedPath } from "./paths.ts";
import { Effect } from "effect";
import { utimes } from "node:fs/promises";
import { join } from "node:path";

export interface HarnessDefinition {
  instructions: string;
  skills: string;
  prefixChannel: AcpPrefixChannel;
  prepareInstructionsBridge?: typeof prepareClaudeBridge;
  managedEnvironment?: (folder: string, prefixFile?: string) => Record<string, string>;
}

export const harnessDefinitions = {
  opencode: {
    instructions: harnessInstructionsFiles.opencode,
    skills: harnessSkillFolders.opencode,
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
        skills: [join(folder, harnessSkillFolders.opencode)],
      }),
    }),
  },
  claude: {
    instructions: harnessInstructionsFiles.claude,
    skills: harnessSkillFolders.claude,
    prefixChannel: acpManifest.claude.prefixChannel,
    prepareInstructionsBridge: prepareClaudeBridge,
  },
  codex: {
    instructions: harnessInstructionsFiles.codex,
    skills: harnessSkillFolders.codex,
    prefixChannel: acpManifest.codex.prefixChannel,
  },
  antigravity: {
    instructions: harnessInstructionsFiles.antigravity,
    skills: harnessSkillFolders.antigravity,
    prefixChannel: acpManifest.antigravity.prefixChannel,
  },
} satisfies Record<HarnessKind, HarnessDefinition>;

export const prepareHarnessEnvironment = Effect.fnUntraced(function* (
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

export const connectHarness = Effect.fn("harness.connect")(function* (
  harness: HarnessKind,
  context: AdapterContext,
  prefix: string,
  resumeId?: string,
  log?: AcpDiagnosticLog,
  detectionEnvironment?: DetectEnvironment,
) {
  const launch = yield* requireAgent(harness, detectionEnvironment);
  const definition: HarnessDefinition = harnessDefinitions[harness];
  const launchEnvironment = yield* prepareHarnessEnvironment(
    harness,
    context.managedDirectory || context.directory,
    prefix,
  );
  return yield* connectAcpAdapter({
    log: context.log ?? log,
    launch,
    prefixChannel: definition.prefixChannel,
    prefix,
    resumeId,
    replayFrom: context.replayFrom,
    context,
    launchEnvironment,
  });
});
