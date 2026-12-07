import {
  harnessKinds,
  type HarnessConfiguration,
  type HarnessHost,
  type HarnessLocalScope,
} from "@substrate/contracts/harness-runtime";

import { writeAgentFiles } from "../agent-folder/config.ts";
import {
  deleteNativeSkill,
  saveNativeSkill,
  scanNativeSkills,
} from "../agent-folder/native-config.ts";
import * as skillPackages from "../agent-folder/skill-packages.ts";
import { skillUpdateDue } from "../agent-folder/skill-updates.ts";
import { HarnessError } from "../errors.ts";
import { safeId, safePath } from "../paths.ts";
import type { HostSessions } from "./sessions.ts";
import type { HostClock } from "./types.ts";
import { realpath } from "node:fs/promises";
import { join } from "node:path";

interface HostFileOptions {
  accountDirectory: string;
  configurations: ReadonlyMap<string, HarnessConfiguration>;
  clock: HostClock;
  sessions: Pick<HostSessions, "changeFiles">;
  assertOpen(): void;
}

type FileMethods = Pick<
  HarnessHost,
  | "scanConfiguration"
  | "scanSkillPackages"
  | "previewSkillSource"
  | "installSkillPackage"
  | "removeSkillPackage"
  | "updateSkillPackages"
  | "setSkillUpdateFrequency"
  | "saveSkill"
  | "deleteSkill"
  | "resetDefaults"
>;

/** Owns agent-folder access and local skill operations, not session lifecycle. */
export function createHostFiles(options: HostFileOptions) {
  const { accountDirectory, configurations, clock, sessions } = options;
  async function directory(scope: HarnessLocalScope, create = false) {
    options.assertOpen();
    if (!harnessKinds.includes(scope.harness))
      throw new HarnessError("invalid-harness", "Unknown harness.");
    safeId(scope.organizationId);
    safeId(scope.agentId);
    const configuration = configurations.get(scope.organizationId);
    if (!configuration?.agents.some((agent) => agent.id === scope.agentId))
      throw new HarnessError("agent-not-found", "Agent is not configured in this organization.");
    const path = await safePath(
      accountDirectory,
      join("orgs", scope.organizationId, scope.agentId),
      create,
    );
    if ((await realpath(path)) !== path)
      throw new HarnessError("unsafe-path", "Agent folder is not canonical.");
    return path;
  }

  async function packageDirectory(scope: HarnessLocalScope) {
    const root = await directory(scope);
    if (
      !configurations
        .get(scope.organizationId)
        ?.agents.some((agent) => agent.id === scope.agentId && agent.harness === scope.harness)
    )
      throw new HarnessError("invalid-harness", "Use this agent's configured harness.");
    return root;
  }

  function changeFiles<T>(scope: HarnessLocalScope, action: (root: string) => Promise<T>) {
    return sessions.changeFiles(scope, () => packageDirectory(scope), action);
  }

  const methods: FileMethods = {
    async scanConfiguration(scope) {
      return { ...scope, skills: await scanNativeSkills(await directory(scope), scope.harness) };
    },
    async scanSkillPackages(scope) {
      return skillPackages.scanSkillPackages(await packageDirectory(scope));
    },
    async previewSkillSource(input) {
      return skillPackages.previewSkillSource(await packageDirectory(input), input.source);
    },
    async installSkillPackage(input) {
      const reserved = configurations
        .get(input.organizationId)
        ?.agents.find((agent) => agent.id === input.agentId)
        ?.managedSkills.some((skill) => skill.id === input.name);
      if (reserved)
        throw new HarnessError("invalid-skill", "This name is reserved for a managed skill.");
      return changeFiles(input, (root) =>
        skillPackages.installSkillPackage(root, input.harness, input.source, input.name),
      );
    },
    async removeSkillPackage(input) {
      return changeFiles(input, (root) =>
        skillPackages.removeSkillPackage(root, input.harness, input.name),
      );
    },
    async updateSkillPackages(input) {
      const state = await skillPackages.scanSkillPackages(await packageDirectory(input));
      if (!state.skills.length || (input.scheduled && !skillUpdateDue(state.updates, clock.now())))
        return;
      return changeFiles(input, (root) =>
        skillPackages.updateSkillPackages(root, input.harness, input.scheduled, clock.now()),
      );
    },
    async setSkillUpdateFrequency(input) {
      return skillPackages.setSkillUpdateFrequency(await packageDirectory(input), input.frequency);
    },
    async saveSkill(input) {
      const root = await directory(input);
      if (
        (await skillPackages.scanSkillPackages(root)).skills.some(
          (skill) => skill.name === input.skill.id,
        )
      )
        throw new HarnessError(
          "invalid-skill",
          "Catalog skills cannot be edited. Create a custom skill instead.",
        );
      await saveNativeSkill(root, input.harness, input.skill);
    },
    async deleteSkill(input) {
      const root = await directory(input);
      if (
        (await skillPackages.scanSkillPackages(root)).skills.some(
          (skill) => skill.name === input.id,
        )
      )
        throw new HarnessError("invalid-skill", "Remove catalog skills through the catalog.");
      await deleteNativeSkill(root, input.harness, input.id);
    },
    async resetDefaults(scope) {
      const agent = configurations
        .get(scope.organizationId)
        ?.agents.find((agent) => agent.id === scope.agentId && agent.harness === scope.harness);
      if (!agent)
        throw new HarnessError("agent-not-found", "Agent is not configured for this harness.");
      // Explicit setup can prepare files while the agent remains paused.
      await writeAgentFiles(await directory(scope, true), agent, { replaceInstructions: true });
    },
  };
  return { directory, methods };
}
