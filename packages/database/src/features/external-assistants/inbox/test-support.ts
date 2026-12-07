import { externalStaticTools } from "@substrate/contracts/external-assistants/tools";

import { workspaceContext } from "../../../core/session/workspace";
import { actors, messagingConversations, messagingParticipants } from "../../../schema";
import type { setupDatabase } from "../../../testing/database/database";
import { createExternalAssistantRepository } from "../identity/repository";
import type { ExternalAssistantIdentity } from "../identity/repository";
import { externalInboxItems } from "./inbox.schema";
import { externalInboxTools } from "./tools";
import { asc, eq } from "drizzle-orm";
import type { z } from "zod";

type Fixture = ReturnType<typeof setupDatabase>;
type Tools = typeof externalStaticTools;

/** An enabled assistant of `userId` in the fixture's first workspace, with its actor. */
export async function externalAssistant(f: Fixture, userId = "alice", name = "Muse") {
  await f.verifyEmails();
  const created = await createExternalAssistantRepository(f.db, userId, f.orgA).create({
    provider: "muse",
    name,
  });
  const [actor] = await f.db
    .select({ entityId: actors.entityId })
    .from(actors)
    .where(eq(actors.externalAssistantId, created.id));
  const identity: ExternalAssistantIdentity = {
    assistantId: created.id,
    userId,
    organizationId: f.orgA,
    actorEntityId: actor!.entityId,
    provider: "muse",
    name,
    disabledApps: [],
  };
  return { id: created.id, actorId: actor!.entityId, identity };
}

type Assistant = Awaited<ReturnType<typeof externalAssistant>>;

/** Adds the assistant to a conversation, as adding an agent does. */
export function joinConversation(f: Fixture, conversationId: string, assistant: Assistant) {
  return f.db.insert(messagingParticipants).values({
    organizationId: f.orgA,
    conversationId,
    actorEntityId: assistant.actorId,
    actorType: "agent",
  });
}

/** Alice's agent DM with her assistant. */
export async function assistantDm(f: Fixture, assistant: Assistant) {
  const [conversation] = await f.db
    .insert(messagingConversations)
    .values({ organizationId: f.orgA, createdBy: "alice", kind: "agent_dm", private: true })
    .returning();
  await f.db.insert(messagingParticipants).values({
    organizationId: f.orgA,
    conversationId: conversation!.id,
    actorEntityId: f.alice,
    actorType: "human",
  });
  await joinConversation(f, conversation!.id, assistant);
  return conversation!;
}

export function inboxOf(f: Fixture, assistantId?: string) {
  return f.db
    .select()
    .from(externalInboxItems)
    .where(assistantId ? eq(externalInboxItems.assistantId, assistantId) : undefined)
    .orderBy(asc(externalInboxItems.id));
}

/** The assistant's inbox tools, each call in its own transaction, with parsed input. */
export function asAssistant(f: Fixture, assistant: Assistant) {
  const run = <T>(work: (tools: ReturnType<typeof externalInboxTools>) => Promise<T>) =>
    f.db.transaction(async (tx) => {
      const { context } = await workspaceContext(tx, {
        userId: assistant.identity.userId,
        organizationId: assistant.identity.organizationId,
        actorEntityId: assistant.actorId,
      });
      return work(externalInboxTools(context, assistant.identity));
    });
  return {
    getInbox: (input: z.input<Tools["get_inbox"]["input"]> = {}) =>
      run((tools) => tools.get_inbox(externalStaticTools.get_inbox.input.parse(input))),
    getItemContext: (itemId: string) => run((tools) => tools.get_item_context({ itemId })),
    reply: (input: Omit<z.input<Tools["reply"]["input"]>, "requestId">) =>
      run((tools) =>
        tools.reply(
          externalStaticTools.reply.input.parse({ requestId: crypto.randomUUID(), ...input }),
        ),
      ),
    acknowledge: (input: z.input<Tools["acknowledge_item"]["input"]>) =>
      run((tools) =>
        tools.acknowledge_item(externalStaticTools.acknowledge_item.input.parse(input)),
      ),
  };
}
