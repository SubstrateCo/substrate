import type { EpochRotationReason } from "@substrate/client-storage/agent-work";
import { agentApps, appAvailability, POLICY_ROTATE_BELOW } from "@substrate/contracts/agent-tools";

import type { RuntimeContext } from "./context.ts";

export const handoffInstruction =
  "This session is about to restart with a fresh context. Call save_handoff once with the objectives, the open work, and the references the next session needs to continue. Do not reply or post anything. Then end your turn.";

export function createEpochs(context: RuntimeContext) {
  async function rotate(sessionId: string, reason: EpochRotationReason) {
    const request = await context.store.nativeSessions.requestRotation(
      context.organizationId,
      sessionId,
      reason,
      context.now(),
    );
    if (request.action !== "submit") return;
    await context.host
      .submitEpoch(context.organizationId, {
        sessionId,
        fromEpoch: request.fromEpoch,
        body: handoffInstruction,
      })
      .catch(() => context.log("Could not ask for a fresh agent session."));
    context.changed({});
  }

  return {
    async refreshSettings() {
      const org = context.organizationId;
      const enabledApps = await context.enabledApps?.();
      for (const agent of await context.agents.all()) {
        const availability = enabledApps && appAvailability(agentApps(enabledApps, agent));
        const sessions = await context.store.nativeSessions.openForAgent(
          org,
          agent.id,
          availability ?? null,
        );
        if (!sessions.length) continue;
        const workspace = await context.store.workspaces.get(org, agent.id);
        for (const session of sessions) {
          if (!session.hasLine) await rotate(session.sessionId, "policy");
          else if (session.workspace !== workspace) await rotate(session.sessionId, "workspace");
        }
      }
    },
    async rotateOutdatedPolicy() {
      for (const session of await context.store.nativeSessions.outdatedPolicy(
        context.organizationId,
        POLICY_ROTATE_BELOW,
      ))
        await rotate(session.sessionId, "policy");
    },
  };
}
