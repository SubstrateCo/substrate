import { realtimeKeys } from "@substrate/contracts/realtime";
import type { ActorType } from "@substrate/contracts/records";

import type { RepositoryContext } from "../../../core/repository-context";
import type { SessionIdentity } from "../../../core/session/identity";
import { messageReferences } from "../../../core/text/references";
import { mentionedAgents, addressedText } from "../../agent-work/admission/messages/addressing";
import { applyMessageEffects } from "../../context/message-references/message-effects";
import type { ApplicationEventBus } from "../../events";
import { notify } from "../../notifications/effects";
import { membershipHints, messageChangeHints, referenceChangeHints } from "../../realtime/routing";
import { hintDiscussionChange } from "../discussions";
import type { messagingConversations, messagingMessages } from "../schema";
import { trackMessages } from "./analytics";
import { clearMessageMentions, releaseDeletedMessages } from "./editing/message-release";

type Message = typeof messagingMessages.$inferSelect;
type MessageChange = {
  context: RepositoryContext;
  scope: Readonly<SessionIdentity>;
  actor: { entityId: string; type: ActorType };
  conversation: typeof messagingConversations.$inferSelect & { hasThreadDiscussions: boolean };
  after: Message;
};
export type MessageEvents = {
  "thread.updated": {
    context: RepositoryContext;
    threadId: string;
    before: { readonly settled: boolean };
    after: { readonly settled: boolean };
    changedFields: readonly ["settled"];
    pending: { entityId: string }[];
  };
  "message.created": MessageChange & {
    attachmentCount: number;
    seenBy: string[];
    joined: boolean;
    archived: boolean;
    subscribed: boolean;
    checkAddress: boolean;
  };
  "message.updated": MessageChange & { before: Message; changedFields: readonly ["body"] };
  "message.deleted": MessageChange & { before: Message; deleted: Message[] };
};

export function registerMessageListeners(bus: ApplicationEventBus) {
  bus.on("message.created", deliverMessage);
  bus.on("message.updated", handleMessageChange);
  bus.on("message.deleted", handleMessageChange);
}

async function deliverMessage({
  context,
  scope,
  actor,
  conversation,
  after,
  attachmentCount,
  seenBy,
  joined,
}: MessageEvents["message.created"]) {
  const peerAttention =
    actor.type === "agent" &&
    mentionedAgents(after.body).size > 0 &&
    !messageReferences(addressedText(after.body)).some((reference) => reference.kind === "person");
  const effects = await applyMessageEffects(context, scope, after, conversation, {
    seenBy,
    delivery: !peerAttention,
  });
  trackMessages(context, "message_sent", [after], conversation, {
    attachmentCount,
    referencedAgentIds: effects.referencedAgentIds,
  });
  await hintDiscussionChange(context, conversation, after);
  for (const hint of messageChangeHints(
    {
      conversationId: conversation.id,
      organizationId: scope.organizationId,
      messageId: after.id,
      threadId: after.threadId,
    },
    effects,
  ))
    context.effects.hint(hint);
  if (joined)
    for (const hint of membershipHints(conversation, {
      joined: [
        { entityId: actor.entityId, organizationId: scope.organizationId, type: actor.type },
      ],
    }))
      context.effects.hint(hint);
}

const mentionedPeople = (body: string) =>
  messageReferences(body).flatMap((reference) =>
    reference.kind === "person" ? [reference.id] : [],
  );

async function handleMessageChange(event: MessageEvents["message.updated" | "message.deleted"]) {
  const { context, scope, actor, conversation, after } = event;
  const changed = "deleted" in event ? event.deleted : [after];
  const ids = changed.map(({ id }) => id);
  const referenced = await clearMessageMentions(context.db, ids);
  if ("deleted" in event) {
    await releaseDeletedMessages(context.db, ids);
    trackMessages(context, "message_deleted", changed, conversation);
  } else {
    const effects = await applyMessageEffects(context, scope, after, conversation, {
      delivery: false,
    });
    referenced.push(...effects.work);
    const before = new Set(mentionedPeople(event.before.body));
    const added = mentionedPeople(after.body).filter(
      (id) => !before.has(id) && id !== actor.entityId,
    );
    if (added.length)
      await notify(
        context,
        [{ kind: "mention", recipients: added.map((actorEntityId) => ({ actorEntityId })) }],
        {
          messageId: after.id,
          threadId: after.threadId,
          conversationId: conversation.id,
          conversationOrganizationId: conversation.organizationId,
          eventKey: `${after.id}:mention`,
        },
        {
          actor: {
            organizationId: after.authorOrganizationId,
            entityId: after.authorActorEntityId,
          },
        },
      );
    trackMessages(context, "message_edited", changed, conversation, {
      referencedAgentIds: effects.referencedAgentIds,
    });
  }
  context.effects.hint({
    audience: realtimeKeys.conversation(conversation.id),
    domain: "messaging",
    scope: "edits",
    messageId: after.id,
    threadId: after.threadId,
  });
  for (const hint of referenceChangeHints(conversation.organizationId, referenced))
    context.effects.hint(hint);
  await hintDiscussionChange(context, conversation, after);
}
