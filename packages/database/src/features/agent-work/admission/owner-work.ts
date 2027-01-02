import { isDirectConversation, type ConversationKind } from "@substrate/contracts/messaging/input";
import type { EntityType } from "@substrate/contracts/records";

/** Who wrote a message or made a change. */
export type WorkAuthor =
  | { kind: "human"; userId: string }
  | { kind: "agent"; actorEntityId: string };

/** What may give an agent work: a message, or a change that made it responsible for a record. */
export type WorkCause =
  | {
      type: "message";
      author: WorkAuthor;
      conversationKind: ConversationKind;
      mentioned: boolean;
    }
  | { type: "record"; changedBy: WorkAuthor };

/** The agent the cause may wake, of either kind. */
export type WorkRecipient = { actorId: string; ownerUserId: string; active: boolean };

export type OwnerWorkDenial =
  | "own_message"
  | "own_change"
  | "agent_author"
  | "not_owner"
  | "not_active"
  | "not_triggered";

export type OwnerWorkDecision =
  | { type: "allow"; kind: "mention" | "direct_message" | "record" }
  | { type: "deny"; reason: OwnerWorkDenial };

/**
 * Checks only the owner-authored path. Delegation and Jev routing are handled by callers.
 */
export function decideOwnerWork(cause: WorkCause, agent: WorkRecipient): OwnerWorkDecision {
  const author = cause.type === "message" ? cause.author : cause.changedBy;
  if (author.kind === "agent") {
    if (author.actorEntityId !== agent.actorId) return { type: "deny", reason: "agent_author" };
    return { type: "deny", reason: cause.type === "message" ? "own_message" : "own_change" };
  }
  if (author.userId !== agent.ownerUserId) return { type: "deny", reason: "not_owner" };
  if (!agent.active) return { type: "deny", reason: "not_active" };
  if (cause.type === "record") return { type: "allow", kind: "record" };
  if (cause.mentioned) return { type: "allow", kind: "mention" };
  if (isDirectConversation(cause.conversationKind))
    return { type: "allow", kind: "direct_message" };
  return { type: "deny", reason: "not_triggered" };
}

export function authorizeRecordWork(
  trigger: { changedBy: WorkAuthor; entity: { type: EntityType } },
  agent: Pick<WorkRecipient, "actorId" | "ownerUserId">,
  delegation: { ownerUserId: string } | null | undefined,
): { type: "allow"; delegated: boolean } | { type: "deny"; reason: OwnerWorkDenial } {
  const owner = decideOwnerWork(
    { type: "record", changedBy: trigger.changedBy },
    { ...agent, active: true },
  );
  if (owner.type === "allow") return { type: "allow", delegated: false };
  if (
    owner.reason === "agent_author" &&
    trigger.entity.type === "task" &&
    delegation?.ownerUserId === agent.ownerUserId
  ) {
    return { type: "allow", delegated: true };
  }
  return owner;
}
