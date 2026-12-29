import type { HarnessKind, SkillUpdateFrequency } from "@substrate/contracts/harness-runtime";

import { queryOptions, skipToken, type QueryClient } from "@tanstack/react-query";

import { useInvalidatingMutation, useSettlingMutation } from "../invalidation";
import { queryKeys } from "../keys";
import { invalidateLocalConfiguration } from "./local-configuration";
import { searchSkills } from "@/api/agents/skill-catalog";
import { createDeviceSkillPackages } from "@/api/device/skills";

export const skillSearchOptions = (userId: string, query: string) =>
  queryOptions({
    queryKey: queryKeys.skillCatalog(userId, query),
    queryFn: query.length >= 2 ? ({ signal }) => searchSkills(query, signal) : skipToken,
    staleTime: 60_000,
    retry: false,
  });

export function skillPackageController(agentId: string, harness: HarnessKind, available: boolean) {
  return createDeviceSkillPackages(agentId, harness, available);
}
type Controller = ReturnType<typeof skillPackageController>;

export const skillPackagesOptions = (
  userId: string,
  organizationId: string,
  agentId: string,
  harness: HarnessKind,
  controller: Controller,
) =>
  queryOptions({
    queryKey: queryKeys.skillPackages(userId, organizationId, agentId, harness),
    queryFn: controller ? controller.scan : skipToken,
    retry: false,
  });

export const skillSourceOptions = (
  userId: string,
  organizationId: string,
  agentId: string,
  source: string,
  controller: Controller,
) =>
  queryOptions({
    queryKey: queryKeys.skillSource(userId, organizationId, agentId, source),
    queryFn: controller && source ? () => controller.preview(source) : skipToken,
    retry: false,
    staleTime: 5 * 60_000,
  });

export function useSkillPackageMutations(
  userId: string,
  organizationId: string,
  agentId: string,
  harness: HarnessKind,
  controller: Controller,
) {
  function requireController() {
    if (!controller) throw new Error("Open this agent on its home desktop to manage skills.");
    return controller;
  }
  const invalidate = (client: QueryClient) =>
    invalidateLocalConfiguration(client, {
      queryKey: queryKeys.localAgentConfiguration(userId, organizationId, agentId, harness),
    });
  return {
    install: useSettlingMutation(
      (input: { source: string; name: string }) => requireController().install(input),
      invalidate,
    ),
    remove: useSettlingMutation((name: string) => requireController().remove(name), invalidate),
    update: useSettlingMutation(() => requireController().update(), invalidate),
    frequency: useInvalidatingMutation(
      (value: SkillUpdateFrequency) => requireController().frequency(value),
      invalidate,
    ),
  };
}
