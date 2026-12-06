import type { HarnessSkillsChange } from "@substrate/contracts/harness/ipc";

import { QueryClient } from "@tanstack/react-query";

import { queryKeys } from "../keys";
import { skillPackagesOptions, subscribeSkillChanges } from "./skill-catalog";
import { expect, test } from "bun:test";

test("skill packages refresh on the desktop's change event, not on a timer", () => {
  // Baseline: the packages view scanned the skills folder over the bridge every 60 s while open.
  // SAFETY: the options only read the controller's scan, which this one implements.
  const controller = { scan: async () => ({ skills: [] }) } as never;
  const options = skillPackagesOptions("user", "org", "a1", "opencode", controller);
  expect(options.refetchInterval).toBeUndefined();

  const listeners: ((change: HarnessSkillsChange) => void)[] = [];
  const bridge = {
    onSkillsChange(callback: (change: HarnessSkillsChange) => void) {
      listeners.push(callback);
      return () => void listeners.splice(listeners.indexOf(callback), 1);
    },
  };
  const client = new QueryClient();
  const packages = queryKeys.skillPackages("user", "org", "a1", "opencode");
  const configuration = queryKeys.localAgentConfiguration("user", "org", "a1", "opencode");
  const other = queryKeys.skillPackages("user", "org", "a2", "opencode");
  for (const key of [packages, configuration, other]) client.setQueryData(key, {});
  // SAFETY: the test bridge implements the one method this subscription uses.
  const unsubscribe = subscribeSkillChanges(client, "user", "org", bridge as never);
  listeners[0]!({ organizationId: "other-org", agentId: "a1" });
  expect(client.getQueryState(packages)?.isInvalidated).toBe(false);
  listeners[0]!({ organizationId: "org", agentId: "a1" });
  expect(client.getQueryState(packages)?.isInvalidated).toBe(true);
  expect(client.getQueryState(configuration)?.isInvalidated).toBe(true);
  expect(client.getQueryState(other)?.isInvalidated).toBe(false);
  unsubscribe?.();
  expect(listeners).toEqual([]);
  client.clear();
});
