import type { HarnessCatalog } from "@substrate/contracts/agents";
import { skillPackagesSchema, type SkillPackages } from "@substrate/contracts/harness-runtime";
import { nextSkillUpdateAt } from "@substrate/harness-runtime/skill-updates";

import type { DiagnosticLog } from "@substrate/agent-daemon-client/diagnostic-log";
import type { HarnessWorker } from "../worker/protocol.ts";
import { homedAgents } from "./local-configuration.ts";
import { Effect } from "effect";

// External edits are visible within an hour. All agents share the same sweep.
const backstopMs = 60 * 60_000;

export function createSkillScans(diagnostic?: DiagnosticLog) {
  const nextScan = new Map<string, number>();
  let revision = 0;
  let sweep = 0;

  function remember(agentId: string, packages: SkillPackages, started: number) {
    if (started !== revision) return false;
    const now = Date.now();
    if (sweep <= now) sweep = now + backstopMs;
    const next = packages.skills.length ? nextSkillUpdateAt(packages.updates) : null;
    nextScan.set(agentId, Math.min(next ?? Infinity, sweep));
    return next !== null && next <= now;
  }

  const due = Effect.fn("Harness.dueForUpdates")(function* (
    worker: HarnessWorker,
    catalog: HarnessCatalog,
    active: () => boolean,
  ) {
    const now = Date.now();
    const agents: HarnessCatalog["agents"] = [];
    for (const agent of homedAgents(catalog)) {
      if (!agent.enabled || (nextScan.get(agent.id) ?? 0) > now) continue;
      const started = revision;
      // An unreadable state leaves the decision to the update itself.
      const packages = yield* Effect.tryPromise({
        try: async () =>
          skillPackagesSchema.parse(
            await worker.request("scanSkillPackages", {
              organizationId: agent.organizationId,
              agentId: agent.id,
              harness: agent.harness,
              scheduled: true,
            }),
          ),
        catch: () => "unreadable" as const,
      }).pipe(
        Effect.catch((code) =>
          Effect.sync(() => {
            diagnostic?.("harness.maintenance.failed", { operation: "scan", code });
            return undefined;
          }),
        ),
      );
      if (!active()) break;
      if (started !== revision) continue;
      if (!packages || remember(agent.id, packages, started)) {
        // Recheck on the next tick after an update or a busy agent.
        nextScan.delete(agent.id);
        agents.push(agent);
      }
    }
    return agents;
  });

  return {
    due,
    remember,
    get revision() {
      return revision;
    },
    invalidate(agentId: string) {
      revision++;
      nextScan.delete(agentId);
    },
  };
}
