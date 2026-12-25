import type { EpochRotationReason } from "@substrate/client-storage/agent-work";
import { agentApps, appAvailability, POLICY_ROTATE_BELOW } from "@substrate/contracts/agent-tools";

import type { RuntimeContext } from "./context.ts";
import { runtimeCall } from "./work.ts";
import { Effect } from "effect";

export const handoffInstruction =
  "Context restarts now. Call save_handoff once. Keep the owner's exact format, order and exclusions even for completed work. Include open work and references to recheck. Do not post. End the turn.";

/** Idle sessions older than this rotate locally without spending a handoff LLM turn. */
export const handoffDormantMs = 24 * 60 * 60_000;

export function createEpochs(context: RuntimeContext) {
  const rotate = Effect.fn("agentHost.rotate")(function* (
    sessionId: string,
    reason: EpochRotationReason,
    updatedAt?: number,
  ) {
    const now = context.now();
    if (updatedAt !== undefined && now - updatedAt >= handoffDormantMs) {
      yield* runtimeCall(() =>
        context.store.nativeSessions.rotate(context.organizationId, sessionId, now),
      );
      return;
    }
    const request = yield* runtimeCall(() =>
      context.store.nativeSessions.requestRotation(context.organizationId, sessionId, reason, now),
    );
    if (request.action !== "submit") return;
    yield* runtimeCall(() =>
      context.host.submitEpoch(context.organizationId, {
        sessionId,
        fromEpoch: request.fromEpoch,
        body: handoffInstruction,
      }),
    ).pipe(
      Effect.catch(() => {
        context.log("Could not ask for a fresh agent session.");
        return runtimeCall(() =>
          context.store.nativeSessions.retryRotation(
            context.organizationId,
            sessionId,
            request.fromEpoch,
            context.now(),
          ),
        );
      }),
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
        // Only the first sentence lists enabled apps. Changes to the disabled catalog are inert.
        const availability = enabledApps && appAvailability(agentApps(enabledApps, agent));
        const lineStart = availability
          ? availability.slice(0, availability.indexOf(".") + 1)
          : null;
        const sessions = yield* runtimeCall(() =>
          context.store.nativeSessions.openForAgent(org, agent.id, lineStart),
        );
        if (!sessions.length) continue;
        const workspace = yield* runtimeCall(() => context.store.workspaces.get(org, agent.id));
        for (const session of sessions) {
          if (!session.hasLineStart) yield* rotate(session.sessionId, "policy", session.updatedAt);
          else if (session.workspace !== workspace)
            yield* rotate(session.sessionId, "workspace", session.updatedAt);
          else if (session.rotation === "retry")
            yield* rotate(session.sessionId, "policy", session.updatedAt);
        }
      }
    }),
    rotateOutdatedPolicy: Effect.fnUntraced(function* () {
      for (const session of yield* runtimeCall(() =>
        context.store.nativeSessions.outdatedPolicy(context.organizationId, POLICY_ROTATE_BELOW),
      ))
        yield* rotate(session.sessionId, "policy", session.updatedAt);
    }),
  };
}
