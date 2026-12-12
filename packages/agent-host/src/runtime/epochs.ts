import type { EpochRotationReason } from "@substrate/client-storage/agent-work";
import { agentApps, appAvailability, POLICY_ROTATE_BELOW } from "@substrate/contracts/agent-tools";

import type { RuntimeContext } from "./context.ts";
import { runtimeCall } from "./work.ts";
import { Effect } from "effect";

export const handoffInstruction =
  "This session is about to restart with a fresh context. Call save_handoff once with the objectives, the open work, and the references the next session needs to continue. Do not reply or post anything. Then end your turn.";

export function createEpochs(context: RuntimeContext) {
  const rotate = Effect.fn("agentHost.rotate")(function* (
    sessionId: string,
    reason: EpochRotationReason,
  ) {
    const request = yield* runtimeCall(() =>
      context.store.nativeSessions.requestRotation(
        context.organizationId,
        sessionId,
        reason,
        context.now(),
      ),
    );
    if (request.action !== "submit") return;
    yield* runtimeCall(() =>
      context.host.submitEpoch(context.organizationId, {
        sessionId,
        fromEpoch: request.fromEpoch,
        body: handoffInstruction,
      }),
    ).pipe(
      Effect.catch(() =>
        Effect.sync(() => context.log("Could not ask for a fresh agent session.")),
      ),
    );
    context.changed({});
  });

  return {
    refreshSettings: Effect.fn("agentHost.refreshSettings")(function* () {
      const org = context.organizationId;
      const enabledApps = context.enabledApps
        ? yield* runtimeCall(() => context.enabledApps!())
        : undefined;
      for (const agent of yield* runtimeCall(() => context.agents.all())) {
        const availability = enabledApps && appAvailability(agentApps(enabledApps, agent));
        const sessions = yield* runtimeCall(() =>
          context.store.nativeSessions.openForAgent(org, agent.id, availability ?? null),
        );
        if (!sessions.length) continue;
        const workspace = yield* runtimeCall(() => context.store.workspaces.get(org, agent.id));
        for (const session of sessions) {
          if (!session.hasLine) yield* rotate(session.sessionId, "policy");
          else if (session.workspace !== workspace) yield* rotate(session.sessionId, "workspace");
        }
      }
    }),
    rotateOutdatedPolicy: Effect.fnUntraced(function* () {
      for (const session of yield* runtimeCall(() =>
        context.store.nativeSessions.outdatedPolicy(context.organizationId, POLICY_ROTATE_BELOW),
      ))
        yield* rotate(session.sessionId, "policy");
    }),
  };
}
