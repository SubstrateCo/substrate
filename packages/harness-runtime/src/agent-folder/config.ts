import {
  managedInstructionsMarkers,
  type HarnessAgent,
  type HarnessConfiguration,
  type HarnessSkill,
} from "@substrate/contracts/harness-runtime";

import { diagnosticLog, type AcpDiagnosticLog } from "../acp/connection/diagnostics.ts";
import { HarnessError } from "../errors.ts";
import { nativeCall } from "../native.ts";
import {
  resolveAgentDirectory,
  resolveOrganizationDirectory,
  readOptional,
  safeId,
  managedPath,
} from "../paths.ts";
import { harnessDefinitions } from "../registry.ts";
import { writeAtomic } from "./atomic-write.ts";
import {
  adoptSharedLayout,
  AgentFileConflict,
  prepareClaudeBridge,
  syncClaudeSkills,
  transferLocalSkills,
  type ManagedAgentFolder,
} from "./shared-layout.ts";
import { Effect, Result } from "effect";
import { readFile, unlink, writeFile } from "node:fs/promises";

function skillFile(skill: HarnessSkill, managed = true) {
  return `---\nname: ${skill.name}\ndescription: ${JSON.stringify(skill.description)}\n${managed ? "substrateManaged: true\n" : ""}---\n\n${skill.content}`;
}

const writeManagedSkills = Effect.fnUntraced(function* (agentRoot: string, agent: HarnessAgent) {
  for (const { installed, ...skill } of agent.managedSkills) {
    const path = `${harnessDefinitions[agent.harness].skills}/${skill.id}/SKILL.md`;
    const target = yield* managedPath(agentRoot, path, false, true);
    const previous = yield* nativeCall(() =>
      readFile(target, "utf8").catch((error: NodeJS.ErrnoException) => {
        if (error.code !== "ENOENT") throw error;
        return undefined;
      }),
    );
    const owned =
      previous?.startsWith("---\n") &&
      (previous.split("\n---\n", 1)[0]?.includes("\nsubstrateManaged: true") ||
        previous === skillFile(skill, false));
    if (installed) {
      if ((previous === undefined || owned) && previous !== skillFile(skill))
        yield* nativeCall(() => writeFile(target, skillFile(skill), { mode: 0o600 }));
    } else if (owned) yield* nativeCall(() => unlink(target));
  }
});

/** A user may have replaced the whole file since the folder was initialized. */
function mergeInstructions(previous: string | undefined, managed: string): string {
  const { begin, end } = managedInstructionsMarkers;
  const block = `${begin}\n${managed.replaceAll(begin, "").replaceAll(end, "")}${end}\n`;
  if (previous === undefined) return block;
  const start = previous.indexOf(begin);
  const stop = previous.indexOf(end, Math.max(start, 0));
  if (start === -1 && stop === -1) return block + previous;
  const before = start === -1 ? "" : previous.slice(0, start);
  const after = stop === -1 ? "" : previous.slice(stop + end.length).replace(/^\r?\n/, "");
  return `${before}${block}${after}`;
}

/**
 * Seeds the instructions file when it is missing. replaceInstructions also rewrites the managed
 * block of an existing file.
 */
const prepareInstructions = Effect.fn("harness.prepareInstructions")(function* (
  folder: string,
  agent: HarnessAgent,
  options: {
    replaceInstructions?: boolean;
    managedPrefix?: string;
    resetInstructions?: boolean;
    managedFolder?: Omit<ManagedAgentFolder, "agentId">;
    log?: AcpDiagnosticLog;
  } = {},
) {
  const owner =
    agent.harness === "claude" && options.managedFolder
      ? { ...options.managedFolder, agentId: agent.id }
      : undefined;
  yield* adoptSharedLayout(folder, !!owner);
  const { replaceInstructions = false, managedPrefix } = options;
  const content = `${agent.instructions}\n`;
  const target = yield* managedPath(
    folder,
    harnessDefinitions[agent.harness].instructions,
    false,
    true,
  );
  const previous = yield* nativeCall(() => readOptional(target));
  if (agent.harness === "claude") {
    const backup = yield* prepareClaudeBridge(folder, owner);
    if (backup)
      diagnosticLog(options.log)("harness.agent.claude-repaired", {
        level: "info",
        agentId: agent.id,
        relativePath: "CLAUDE.md",
        backup,
      });
  }
  if (previous === undefined || replaceInstructions) {
    const next = mergeInstructions(
      options.resetInstructions ? undefined : previous,
      managedPrefix ? `${managedPrefix}\n${content}` : content,
    );
    if (next !== previous) yield* writeAtomic(target, next);
  }
});

export function prepareAgentInstructions(
  folder: string,
  agent: HarnessAgent,
  options?: Parameters<typeof prepareInstructions>[2],
) {
  return prepareInstructions(folder, agent, options).pipe(
    Effect.tapError((error) =>
      Effect.sync(() => {
        if (error instanceof AgentFileConflict)
          diagnosticLog(options?.log)("harness.agent.file-conflict", {
            level: "error",
            agentId: agent.id,
            code: error.code,
            relativePath: error.relativePath,
          });
      }),
    ),
  );
}

export const prepareAgentFiles = Effect.fnUntraced(function* (
  folder: string,
  agent: HarnessAgent,
  options?: Parameters<typeof prepareInstructions>[2],
) {
  yield* prepareAgentInstructions(folder, agent, options);
  yield* writeManagedSkills(folder, agent);
  yield* transferLocalSkills(folder, agent, options?.log);
  if (agent.harness === "claude") yield* syncClaudeSkills(folder, agent.id, options?.log);
});

export const materialize = Effect.fnUntraced(function* (
  accountDirectory: string,
  config: HarnessConfiguration,
  log?: AcpDiagnosticLog,
) {
  yield* resolveOrganizationDirectory(accountDirectory, config.organizationId);
  const conflicts = new Set<string>();
  const ids = new Set<string>();
  for (const agent of config.agents) {
    safeId(agent.id);
    if (ids.has(agent.id))
      return yield* Effect.fail(
        new HarnessError("duplicate-id", `Duplicate agent ID: ${agent.id}`),
      );
    ids.add(agent.id);
    if (agent.enabled) {
      const folder = yield* resolveAgentDirectory(
        accountDirectory,
        config.organizationId,
        agent.id,
        agent.directoryName,
      );
      const result = yield* Effect.result(
        prepareAgentFiles(folder, agent, {
          log,
          managedFolder: { accountDirectory, organizationId: config.organizationId },
        }),
      );
      if (Result.isFailure(result)) {
        if (!(result.failure instanceof AgentFileConflict))
          return yield* Effect.fail(result.failure);
        conflicts.add(agent.id);
      }
    }
  }
  return conflicts;
});
