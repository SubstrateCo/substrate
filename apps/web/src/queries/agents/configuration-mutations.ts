import type { SaveSkillInput } from "@substrate/contracts/agents";

import { useMutation, useQueryClient } from "@tanstack/react-query";

import { invalidateLocalConfiguration, type LocalAgentConfiguration } from "./local-configuration";
import type { LocalConfigurationController } from "@/lib/desktop/agents/local-configuration-controller";

export function useAgentConfigurationMutations(local: LocalAgentConfiguration | undefined) {
  const client = useQueryClient();
  const run =
    <T, R>(action: (controller: LocalConfigurationController, input: T) => Promise<R>) =>
    (input: T) => {
      if (!local) throw new Error("Select a workspace in the desktop app.");
      return action(local.controller, input);
    };
  const onSuccess = () => local && invalidateLocalConfiguration(client, local);
  const save = useMutation({
    mutationFn: run((controller, input: SaveSkillInput) => controller.saveSkill(input)),
    onSuccess,
  });
  const remove = useMutation({
    mutationFn: run((controller, id: string) => controller.deleteSkill(id)),
    onSuccess,
  });
  const reset = useMutation({
    mutationFn: run((controller) => controller.resetDefaults()),
    onSuccess,
  });
  const chooseWorkspace = useMutation<void, Error, void>({
    mutationFn: run((controller) => controller.chooseWorkspace()),
    onSuccess,
  });
  const clearWorkspace = useMutation<void, Error, void>({
    mutationFn: run((controller) => controller.clearWorkspace()),
    onSuccess,
  });
  return { save, remove, reset, chooseWorkspace, clearWorkspace };
}
