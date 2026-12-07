import type { ConversationKind } from "@substrate/contracts/messaging/input";
import type { PresenceCall, UpdatePresencePreferences } from "@substrate/contracts/presence";
import { AccessDeniedError, ValidationError } from "@substrate/database";
import {
  authorizedPresencePeople,
  liveMeetingOf,
  readPresencePreferences,
  writePresencePreferences,
  type Database,
} from "@substrate/database/trusted";

import type { CommittedPublisher } from "../../shared/committed";
import type { WorkspaceScope } from "../../shared/scope/types";
import { serviceResult } from "../../shared/service-result";

/** The conversations that hold meetings. */
type MeetingKind = Extract<ConversationKind, "channel" | "dm" | "group">;
const isMeetingKind = (kind: ConversationKind): kind is MeetingKind =>
  kind === "channel" || kind === "dm" || kind === "group";

export function createPresenceService(deps: { db: Database; publish: CommittedPublisher }) {
  /**
   * Where a person's call is, for a viewer who may see their presence. The viewer learns the
   * conversation only when they may join its call; otherwise only that the person is in a call.
   */
  async function call(scope: WorkspaceScope, actorId: string): Promise<PresenceCall> {
    const person = (await authorizedPresencePeople(deps.db, scope, [actorId])).at(0);
    const visible =
      person &&
      person.preferences.sharing &&
      (person.organizationId === scope.organizationId || person.preferences.partnerSharing) &&
      person.preferences.mode !== "offline";
    if (!visible) return { inCall: false };
    const live = await liveMeetingOf(deps.db, person.userId);
    if (!live) return { inCall: false };
    const kind = live.kind;
    if (!isMeetingKind(kind)) return { inCall: true, call: null };
    let snapshot;
    try {
      snapshot = await scope.repositories.meetings.snapshot(
        live.conversationId,
        live.threadId ?? undefined,
      );
    } catch (error) {
      // The viewer cannot open the conversation or the call's thread.
      if (error instanceof AccessDeniedError || error instanceof ValidationError)
        return { inCall: true, call: null };
      throw error;
    }
    if (snapshot.call?.id !== live.callId) return { inCall: true, call: null };
    return {
      inCall: true,
      call: {
        conversationId: live.conversationId,
        callId: live.callId,
        threadId: live.threadId,
        kind,
        name: kind === "channel" ? live.name : null,
        private: live.private,
        participants: snapshot.call.participants
          .filter((participant) => participant.actorId !== actorId)
          .map((participant) => participant.displayName),
      },
    };
  }
  return {
    get(scope: WorkspaceScope) {
      return serviceResult(async () => ({
        preferences: (await readPresencePreferences(deps.db, scope)).preferences,
      }));
    },
    update(scope: WorkspaceScope, input: UpdatePresencePreferences) {
      return serviceResult(async () => {
        // Only a private settings invalidation is durable. Replay reads current SQL preferences.
        const result = await deps.publish(await writePresencePreferences(deps.db, scope, input));
        return { preferences: result.preferences };
      });
    },
    call(scope: WorkspaceScope, input: { actorId: string }) {
      return serviceResult(() => call(scope, input.actorId));
    },
  };
}
export type PresenceService = ReturnType<typeof createPresenceService>;
