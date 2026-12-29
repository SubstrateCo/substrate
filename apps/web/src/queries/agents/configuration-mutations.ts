import type { SaveSkillInput } from "@substrate/contracts/agents";

import type { QueryClient } from "@tanstack/react-query";

import { useInvalidatingMutation } from "../invalidation";
import { invalidateLocalConfiguration, type LocalAgentConfiguration } from "./local-configuration";

function configuration(local: LocalAgentConfiguration | undefined) {
  return {
    requireController: () => {
      if (!local) throw new Error("Select a workspace in the desktop app.");
      return local.controller;
    },
    invalidate: (client: QueryClient) => local && invalidateLocalConfiguration(client, local),
  };
}

export function useAgentSkillMutations(local: LocalAgentConfiguration | undefined) {
  const { requireController, invalidate } = configuration(local);
  return {
    save: useInvalidatingMutation(
      (input: SaveSkillInput) => requireController().saveSkill(input),
      invalidate,
    ),
    remove: useInvalidatingMutation(
      (id: string) => requireController().deleteSkill(id),
      invalidate,
    ),
    reset: useInvalidatingMutation(() => requireController().resetDefaults(), invalidate),
  };
}

export function useAgentWorkspaceMutations(local: LocalAgentConfiguration | undefined) {
  const { requireController, invalidate } = configuration(local);
  return {
    chooseWorkspace: useInvalidatingMutation(
      () => requireController().chooseWorkspace(),
      invalidate,
    ),
    clearWorkspace: useInvalidatingMutation(() => requireController().clearWorkspace(), invalidate),
  };
}
