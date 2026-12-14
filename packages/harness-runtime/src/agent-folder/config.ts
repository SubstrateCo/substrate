import {
  managedInstructionsMarkers,
  type HarnessAgent,
  type HarnessConfiguration,
  type HarnessSkill,
} from "@substrate/contracts/harness-runtime";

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
import { adoptSharedLayout, prepareClaudeBridge } from "./shared-layout.ts";
import { Effect } from "effect";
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

/**
 * Owns only the managed block. A file without markers predates managed blocks and is replaced
 * once.
 */
function mergeInstructions(previous: string | undefined, managed: string): string {
  const { begin, end } = managedInstructionsMarkers;
  const block = `${begin}\n${managed.replaceAll(begin, "").replaceAll(end, "")}${end}\n`;
  if (previous === undefined) return block;
  const start = previous.indexOf(begin);
  const stop = previous.indexOf(end, Math.max(start, 0));
  if (start === -1 && stop === -1) return block;
  const before = start === -1 ? "" : previous.slice(0, start);
  const after = stop === -1 ? "" : previous.slice(stop + end.length).replace(/^\r?\n/, "");
  return `${before}${block}${after}`;
}

/**
 * Seeds the instructions file when it is missing. replaceInstructions also rewrites the managed
 * block of an existing file.
 */
export const prepareAgentFiles = Effect.fn("harness.prepareAgentFiles")(function* (
  folder: string,
  agent: HarnessAgent,
  options: {
    replaceInstructions?: boolean;
    managedPrefix?: string;
    resetInstructions?: boolean;
  } = {},
) {
  yield* adoptSharedLayout(folder);
  const { replaceInstructions = false, managedPrefix } = options;
  const content = `${agent.instructions}\n`;
  const target = yield* managedPath(
    folder,
    harnessDefinitions[agent.harness].instructions,
    false,
    true,
  );
  const previous = yield* nativeCall(() => readOptional(target));
  if (previous === undefined || replaceInstructions) {
    const next = mergeInstructions(
      options.resetInstructions ? undefined : previous,
      managedPrefix ? `${managedPrefix}\n${content}` : content,
    );
    if (next !== previous) yield* writeAtomic(target, next);
  }
  yield* writeManagedSkills(folder, agent);
  if (agent.harness === "claude") yield* prepareClaudeBridge(folder);
});

export const materialize = Effect.fnUntraced(function* (
  accountDirectory: string,
  config: HarnessConfiguration,
) {
  const directory = yield* resolveOrganizationDirectory(accountDirectory, config.organizationId);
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
      yield* prepareAgentFiles(folder, agent);
    }
  }
  return directory;
});
