import type { ServerToolName } from "@substrate/contracts/agent-tools/tools";
import {
  askRequestPayload,
  type agentAsk,
  type ProposalAction,
} from "@substrate/contracts/agent-work";
import { externalRequestLimits } from "@substrate/contracts/external-assistants";
import { realtimeKeys } from "@substrate/contracts/realtime";

import { effectsFor } from "../../../core/effects";
import type { DatabaseExecutor } from "../../../core/executor";
import type { RepositoryContext } from "../../../core/repository-context";
import type { SessionIdentity } from "../../../core/session/identity";
import { ValidationError } from "../../../errors";
import type { Place } from "../../agent-work/place";
import { createAsyncRequest } from "../../agent-work/requests/async-requests";
import { proposeToolCall } from "../../mcp/execution/proposals";
import type { ExternalAssistantIdentity } from "../identity/repository";
import { externalInboxItems } from "../inbox/inbox.schema";
import { and, eq } from "drizzle-orm";
import type { z } from "zod";

type Assistant = Pick<
  ExternalAssistantIdentity,
  "assistantId" | "userId" | "organizationId" | "actorEntityId"
>;

const none: Place = { conversationId: null, threadId: null, anchorMessageId: null };

const expiry = () => new Date(Date.now() + externalRequestLimits.ttlMs);

/** Tells the owner's clients that Needs you changed, and queues the owner's push alerts. */
export function hintOwner(db: DatabaseExecutor, owner: { userId: string; organizationId: string }) {
  effectsFor(db).hint({
    audience: realtimeKeys.user(owner.userId),
    domain: "agent-work",
    workOrganizationId: owner.organizationId,
  });
}

/** The agent request columns of an external agent: its row, its owner and its actor. */
const requester = (assistant: Assistant) => ({
  organizationId: assistant.organizationId,
  userAgentId: assistant.assistantId,
  ownerUserId: assistant.userId,
  agentActorEntityId: assistant.actorEntityId,
});

/**
 * Proposes a call that waits for the owner, through the agents' one proposal path. Its origin is
 * the inbox item the call works on, when it names one, as an agent's is its turn; without one (work
 * the assistant's platform scheduled, as an agent's background turn) it has no place and shows
 * only in Needs you. Statements: 1 item read with an item, then the proposal path's.
 */
export async function proposeExternalCall(
  ctx: RepositoryContext,
  identity: Required<SessionIdentity>,
  assistant: Assistant,
  action: { tool: ServerToolName; input: ProposalAction["input"] },
  itemId: string | undefined,
) {
  const place = itemId ? await itemPlace(ctx.db, assistant, itemId) : none;
  return proposeToolCall(
    ctx,
    identity,
    { entityId: assistant.actorEntityId, userAgentId: assistant.assistantId },
    { itemId: itemId || null, place },
    action,
  );
}

/**
 * Where a request about an inbox item shows: under the message that caused the item, in its
 * thread, as an agent's proposal shows in its turn's place. An item without a message (a
 * record or subscription item) has no thread: the request shows only in Needs you. One read.
 */
async function itemPlace(db: DatabaseExecutor, assistant: Assistant, itemId: string) {
  const [item] = await db
    .select({ source: externalInboxItems.sourceRef })
    .from(externalInboxItems)
    .where(
      and(
        eq(externalInboxItems.id, itemId),
        eq(externalInboxItems.assistantId, assistant.assistantId),
      ),
    );
  if (!item)
    throw new ValidationError(
      `Item ${itemId} is not in your inbox. Pass the ID of the item you work on, from get_inbox.`,
    );
  const { messageId, conversationId, threadId } = item.source;
  if (!messageId || !conversationId) return none;
  return { conversationId, threadId: threadId ?? messageId, anchorMessageId: messageId };
}

/**
 * One question for the owner under the assistant's reply, which the owner answers in the thread
 * or in Needs you: an agent's question, whose origin is the item it answers. 1 insert.
 */
export async function askOwner(
  ctx: RepositoryContext,
  assistant: Assistant,
  ask: z.output<typeof agentAsk>,
  place: Place & { conversationId: string; anchorMessageId: string },
  itemId: string,
) {
  const id = await createAsyncRequest(ctx.db, {
    ...requester(assistant),
    origin: { itemId },
    place,
    expiresAt: expiry(),
    request: { kind: "question", payload: askRequestPayload(ask) },
  });
  hintOwner(ctx.db, assistant);
  return id;
}
