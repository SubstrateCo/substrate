import {
  harnessKinds,
  type HarnessConfiguration,
  type HarnessHost,
  type HarnessLocalScope,
} from "@substrate/contracts/harness-runtime";

import { prepareAgentFiles } from "../agent-folder/config.ts";
import {
  deleteNativeSkill,
  saveNativeSkill,
  scanNativeSkills,
} from "../agent-folder/native-config.ts";
import * as skillPackages from "../agent-folder/skill-packages.ts";
import { skillUpdateDue } from "../agent-folder/skill-updates.ts";
import { HarnessError } from "../errors.ts";
import { nativeCall, NativeLifecycleError, runLifecycle } from "../native.ts";
import { safeIdEffect, resolveAgentDirectory } from "../paths.ts";
import type { HostSessions } from "./sessions.ts";
import type { HostClock, HarnessHostOptions } from "./types.ts";
import { Effect } from "effect";
import { realpath } from "node:fs/promises";

interface HostFileOptions {
  log?: HarnessHostOptions["log"];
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
  const directory = Effect.fnUntraced(function* (scope: HarnessLocalScope, create = false) {
    yield* Effect.try({
      try: () => options.assertOpen(),
      catch: (cause) =>
        cause instanceof HarnessError ? cause : new NativeLifecycleError({ cause }),
    });
    if (!harnessKinds.includes(scope.harness))
      return yield* Effect.fail(new HarnessError("invalid-harness", "Unknown harness."));
    yield* safeIdEffect(scope.organizationId);
    yield* safeIdEffect(scope.agentId);
    const configuration = configurations.get(scope.organizationId);
    const agent = configuration?.agents.find((agent) => agent.id === scope.agentId);
    if (!agent)
      return yield* Effect.fail(
        new HarnessError("agent-not-found", "Agent is not configured in this organization."),
      );
    const path = yield* resolveAgentDirectory(
      accountDirectory,
      scope.organizationId,
      scope.agentId,
      agent.directoryName,
      create,
    );
    if ((yield* nativeCall(() => realpath(path))) !== path)
      return yield* Effect.fail(new HarnessError("unsafe-path", "Agent folder is not canonical."));
    return path;
  });

  const packageDirectory = Effect.fnUntraced(function* (scope: HarnessLocalScope) {
    const root = yield* directory(scope);
    if (
      !configurations
        .get(scope.organizationId)
        ?.agents.some((agent) => agent.id === scope.agentId && agent.harness === scope.harness)
    )
      return yield* Effect.fail(
        new HarnessError("invalid-harness", "Use this agent's configured harness."),
      );
    return root;
  });

  function changeFiles(
    scope: HarnessLocalScope,
    action: (root: string) => Effect.Effect<void, HarnessError | NativeLifecycleError>,
  ) {
    return sessions.changeFiles(scope, packageDirectory(scope), action);
  }

  const assertCustomSkill = Effect.fnUntraced(function* (
    root: string,
    skillId: string,
    message: string,
  ) {
    if (
      (yield* skillPackages.scanSkillPackages(root)).skills.some((skill) => skill.name === skillId)
    )
      return yield* Effect.fail(new HarnessError("invalid-skill", message));
  });

  const methods: FileMethods = {
    scanConfiguration(scope) {
      return runLifecycle(
        Effect.gen(function* () {
          const root = yield* directory(scope);
          const skills = yield* scanNativeSkills(root, scope.harness);
          return { ...scope, skills };
        }),
      );
    },
    scanSkillPackages(scope) {
      return runLifecycle(
        packageDirectory(scope).pipe(Effect.flatMap(skillPackages.scanSkillPackages)),
      );
    },
    previewSkillSource(input) {
      return runLifecycle(
        packageDirectory(input).pipe(
          Effect.flatMap((root) => skillPackages.previewSkillSource(root, input.source)),
        ),
      );
    },
    async installSkillPackage(input) {
      const reserved = configurations
        .get(input.organizationId)
        ?.agents.find((agent) => agent.id === input.agentId)
        ?.managedSkills.some((skill) => skill.id === input.name);
      if (reserved)
        throw new HarnessError("invalid-skill", "This name is reserved for a managed skill.");
      return runLifecycle(
        changeFiles(input, (root) =>
          skillPackages.installSkillPackage(root, input.harness, input.source, input.name),
        ),
      );
    },
    removeSkillPackage(input) {
      return runLifecycle(
        changeFiles(input, (root) =>
          skillPackages.removeSkillPackage(root, input.harness, input.name),
        ),
      );
    },
    updateSkillPackages(input) {
      return runLifecycle(
        Effect.gen(function* () {
          const root = yield* packageDirectory(input);
          const state = yield* skillPackages.scanSkillPackages(root);
          if (
            !state.skills.length ||
            (input.scheduled && !skillUpdateDue(state.updates, clock.now()))
          )
            return;
          yield* changeFiles(input, (root) =>
            skillPackages.updateSkillPackages(root, input.harness, input.scheduled, clock.now()),
          );
        }),
      );
    },
    setSkillUpdateFrequency(input) {
      return runLifecycle(
        packageDirectory(input).pipe(
          Effect.flatMap((root) => skillPackages.setSkillUpdateFrequency(root, input.frequency)),
        ),
      );
    },
    saveSkill(input) {
      return runLifecycle(
        Effect.gen(function* () {
          const root = yield* directory(input);
          yield* assertCustomSkill(
            root,
            input.skill.id,
            "Catalog skills cannot be edited. Create a custom skill instead.",
          );
          yield* saveNativeSkill(root, input.harness, input.skill);
        }),
      );
    },
    deleteSkill(input) {
      return runLifecycle(
        Effect.gen(function* () {
          const root = yield* directory(input);
          yield* assertCustomSkill(root, input.id, "Remove catalog skills through the catalog.");
          yield* deleteNativeSkill(root, input.harness, input.id);
        }),
      );
    },
    async resetDefaults(scope) {
      const agent = configurations
        .get(scope.organizationId)
        ?.agents.find((agent) => agent.id === scope.agentId && agent.harness === scope.harness);
      if (!agent)
        throw new HarnessError("agent-not-found", "Agent is not configured for this harness.");
      return runLifecycle(
        directory(scope, true).pipe(
          Effect.flatMap((root) =>
            prepareAgentFiles(root, agent, {
              replaceInstructions: true,
              log: options.log,
              managedFolder: { accountDirectory, organizationId: scope.organizationId },
            }),
          ),
        ),
      );
    },
  };
  return { directory, methods };
}
