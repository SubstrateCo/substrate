import { mcpTools, type McpInput, type McpOutput } from "@substrate/contracts/agent-tools/tools";

import { actors } from "../../../core/actors/schema";
import { user } from "../../../core/authentication/schema";
import type { RepositoryContext } from "../../../core/repository-context";
import type { SessionIdentity } from "../../../core/session/identity";
import { ValidationError } from "../../../errors";
import { updateChannel } from "../../messaging/conversations/channel-names";
import { createMessagingService } from "../../messaging/service";
import { messagingBatch } from "./batch";
import { and, eq, inArray } from "drizzle-orm";

/**
 * Creates a channel for the agent's owner. A channel belongs to a person, so the owner creates
 * and owns it; the agent reads it through its owner's membership, as it reads every conversation.
 */
export async function createChannel(
  ctx: RepositoryContext,
  identity: SessionIdentity,
  input: {
    name: string;
    private?: boolean;
    memberActorIds?: string[];
  },
): Promise<Exclude<McpOutput<"create_channels">, { records: unknown }>> {
  const memberIds = [...new Set(input.memberActorIds ?? [])];
  const people = memberIds.length
    ? await ctx.db
        .select({ id: actors.entityId, email: user.email })
        .from(actors)
        .innerJoin(user, eq(user.id, actors.userId))
        .where(
          and(
            eq(actors.organizationId, identity.organizationId),
            eq(actors.type, "human"),
            inArray(actors.entityId, memberIds),
          ),
        )
    : [];
  if (people.length !== memberIds.length)
    throw new ValidationError(
      "memberActorIds takes the actor IDs of people in this workspace, from list_assignees. An agent or an unknown ID cannot join. Nothing was created.",
    );
  const messaging = createMessagingService(ctx.db, {
    userId: identity.userId,
    organizationId: identity.organizationId,
  });
  const channel = await messaging.createConversation(
    {
      kind: "channel",
      name: input.name,
      private: input.private,
      emails: people.map((person) => person.email),
    },
    ctx.scope,
  );
  const members = await messaging.listMembers(channel.id);
  return {
    conversationId: channel.id,
    name: channel.name ?? input.name,
    private: channel.private,
    members: members
      .filter((member) => member.type === "human")
      .map((member) => ({ id: member.actorId, name: member.name, type: member.type })),
  };
}

export function createChannels(
  ctx: RepositoryContext,
  identity: SessionIdentity,
  input: McpInput<"create_channels">,
) {
  const { requestId: _requestId, records, ...single } = input;
  const items = records ?? [
    mcpTools.create_channels.input.shape.records.unwrap().element.parse(single),
  ];
  return messagingBatch(
    ctx,
    items,
    !!records,
    (tx, item) => createChannel(tx, identity, item),
    (item) => item.name.toLowerCase(),
  );
}

export function updateChannels(
  ctx: RepositoryContext,
  identity: SessionIdentity,
  input: McpInput<"update_channels">,
) {
  const { requestId: _requestId, updates, ...single } = input;
  const items = updates ?? [
    mcpTools.update_channels.input.shape.updates.unwrap().element.parse(single),
  ];
  return messagingBatch(
    ctx,
    items,
    !!updates,
    (tx, item) => updateChannel(tx, identity, item),
    (item) => item.conversationId,
  );
}
