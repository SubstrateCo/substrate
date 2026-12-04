import {
  managedInstructionsMarkers,
  type HarnessAgent,
  type HarnessConfiguration,
  type HarnessSkill,
} from "@substrate/contracts/harness-runtime";

import { HarnessError } from "../errors.ts";
import { organizationDirectory, readOptional, safeId, safePath } from "../paths.ts";
import { harnessDefinitions } from "../registry.ts";
import { readFile, unlink, writeFile, rename } from "node:fs/promises";

function skillFile(skill: HarnessSkill, managed = true) {
  return `---\nname: ${skill.name}\ndescription: ${JSON.stringify(skill.description)}\n${managed ? "substrateManaged: true\n" : ""}---\n\n${skill.content}`;
}

async function writeManagedSkills(agentRoot: string, agent: HarnessAgent): Promise<void> {
  for (const { installed, ...skill } of agent.managedSkills) {
    const path = `${harnessDefinitions[agent.harness].skills}/${skill.id}/SKILL.md`;
    const target = await safePath(agentRoot, path, false, true);
    const previous = await readFile(target, "utf8").catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
      return undefined;
    });
    const owned =
      previous?.startsWith("---\n") &&
      (previous.split("\n---\n", 1)[0]?.includes("\nsubstrateManaged: true") ||
        previous === skillFile(skill, false));
    if (installed) {
      if ((previous === undefined || owned) && previous !== skillFile(skill))
        await writeFile(target, skillFile(skill), { mode: 0o600 });
    } else if (owned) await unlink(target);
  }
}

/**
 * The instructions file with `managed` as its managed block. Text outside the markers is kept
 * byte for byte. A file without markers predates managed blocks and is replaced once. With only
 * one marker, the text on its far side is kept.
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
export async function writeAgentFiles(
  folder: string,
  agent: HarnessAgent,
  options: {
    replaceInstructions?: boolean;
    managedPrefix?: string;
    resetInstructions?: boolean;
  } = {},
): Promise<void> {
  const { replaceInstructions = false, managedPrefix } = options;
  const content = `${agent.instructions}\n`;
  const target = await safePath(
    folder,
    harnessDefinitions[agent.harness].instructions,
    false,
    true,
  );
  const previous = await readOptional(target);
  if (previous === undefined || replaceInstructions) {
    const next = mergeInstructions(
      options.resetInstructions ? undefined : previous,
      managedPrefix ? `${managedPrefix}\n${content}` : content,
    );
    if (next !== previous) {
      const temporary = `${target}.${crypto.randomUUID()}.tmp`;
      try {
        await writeFile(temporary, next, { mode: 0o600 });
        await rename(temporary, target);
      } finally {
        await unlink(temporary).catch(() => {});
      }
    }
  }
  await writeManagedSkills(folder, agent);
}

export async function materialize(
  accountDirectory: string,
  config: HarnessConfiguration,
): Promise<string> {
  const directory = await organizationDirectory(accountDirectory, config.organizationId);
  const ids = new Set<string>();
  for (const agent of config.agents) {
    safeId(agent.id);
    if (ids.has(agent.id))
      throw new HarnessError("duplicate-id", `Duplicate agent ID: ${agent.id}`);
    ids.add(agent.id);
    const agentRoot = await safePath(directory, safeId(agent.id), true);
    if (agent.enabled) await writeAgentFiles(agentRoot, agent);
  }
  return directory;
}
