import type { AgentTriggerKind } from "@substrate/contracts/agents";
import { isDirectConversation, type ConversationKind } from "@substrate/contracts/messaging/input";
import type { EntityType } from "@substrate/contracts/records";

import { wakeKind } from "./wake-kind";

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
      /** The owner's trigger kinds that start no work for this agent. */
      disabled: readonly AgentTriggerKind[];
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
 * Who may give an agent work, for agents of either kind: only its owner. An agent never wakes
 * itself or another agent, and another person's message or change gives it no work. An inactive
 * agent gets none. The owner's message gives work when it mentions the agent or is a direct
 * message, unless the owner turned that trigger off; the owner's change gives work when it made the
 * agent responsible for a record. Pure: callers read the facts, and decide on top of an allowed
 * cause where the work goes (a session and turn, or an inbox item).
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
  const kind = wakeKind({
    mentioned: cause.mentioned,
    directMessage: isDirectConversation(cause.conversationKind),
    disabled: cause.disabled,
  });
  if (kind === "mention" || kind === "direct_message") return { type: "allow", kind };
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
