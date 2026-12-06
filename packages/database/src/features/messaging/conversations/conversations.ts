import { isDirectConversation, type ConversationKind } from "@substrate/contracts/messaging/input";
import { realtimeKeys } from "@substrate/contracts/realtime";
import { discussionTypes, type EntityType } from "@substrate/contracts/records";

import { actors } from "../../../core/actors/schema";
import { userAgents } from "../../../core/actors/user-agents.schema";
import { user } from "../../../core/authentication/schema";
import { effectsFor } from "../../../core/effects";
import { unarchivedCondition } from "../../../core/entities/archive";
import { entities } from "../../../core/entities/schema";
import type { DatabaseExecutor } from "../../../core/executor";
import { member, organization } from "../../../core/organizations/schema";
import type { SessionIdentity } from "../../../core/session/identity";
import type { MessagingReader, MessagingSessionResolver } from "../../../core/session/messaging";
import { AccessDeniedError, ValidationError } from "../../../errors";
import { messageEntityReferences } from "../../context/schema";
import { withRemovalHints } from "../../realtime/routing";
import {
  claimConversationChange,
  loadConversation,
  sharedOrganizationIds,
  visibleConversations,
  type Conversation,
} from "../access";
import { requireDiscussionPost } from "../discussions";
import {
  canManage,
  canDelete,
  canShare,
  leaveBlocked,
  leavePlan,
  validateCreate,
  type Viewer,
} from "../policy";
import { messagingConversations, messagingMessages, messagingParticipants } from "../schema";
import { messagingConnections } from "../sharing.schema";
import { sidebarChanged } from "../sidebar/sidebar";
import { directMessageKey } from "./direct-messages/direct-messages";
import { activeMembers, endParticipation, hasOtherPerson, setOwner, writeMembers } from "./members";
import { ownedAgents, recipients } from "./recipients";
import { and, asc, countDistinct, eq, inArray, isNotNull, isNull, ne, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

interface CreateConversationInput {
  kind: ConversationKind;
  name?: string;
  private?: boolean;
  emails?: string[];
  agentIds?: string[];
}

function displayName(name: string | null, members: { name: string }[]) {
  return name ?? (members.map((person) => person.name).join(", ") || null);
}

const subject = alias(entities, "discussion_subject");

/**
 * The record a discussion belongs to. `location` is a child record's container, such as a task's
 * project, so clients open the record without another read.
 */
function subjectView(record: {
  entityId: string;
  entityType: EntityType;
  accessEntityId: string;
  title: string;
}) {
  const entityType = discussionTypes.find((type) => type === record.entityType);
  if (!entityType) return null;
  return {
    entityId: record.entityId,
    entityType,
    location: record.accessEntityId === record.entityId ? null : record.accessEntityId,
    title: record.title,
  };
}

function conversationView(conversation: Conversation) {
  const { id, organizationId, kind, subjectEntityId, name, createdBy, createdAt } = conversation;
  return {
    id,
    organizationId,
    kind,
    subjectEntityId,
    name,
    private: conversation.private,
    createdBy,
    createdAt,
  };
}

export function conversationOperations(
  db: DatabaseExecutor,
  scope: Readonly<SessionIdentity>,
  authenticate: MessagingSessionResolver,
  read: MessagingReader,
) {
  function changed(tx: DatabaseExecutor, conversationId: string, management = false) {
    const effects = effectsFor(tx);
    effects.hint({ audience: realtimeKeys.conversation(conversationId), domain: "messaging" });
    if (management)
      effects.hint({
        audience: realtimeKeys.organization(scope.organizationId),
        domain: "messaging",
      });
  }

  async function managedConversation(
    tx: DatabaseExecutor,
    viewer: Viewer,
    id: string,
    cleanup = false,
  ) {
    if (viewer.agent) throw new AccessDeniedError();
    const [conversation] = await tx
      .select()
      .from(messagingConversations)
      .where(
        and(
          eq(messagingConversations.id, id),
          cleanup && viewer.admin
            ? or(
                visibleConversations(tx, scope),
                eq(messagingConversations.organizationId, scope.organizationId),
              )
            : visibleConversations(tx, scope),
        ),
      );
    if (
      !conversation ||
      !(cleanup ? canDelete(conversation, viewer) : canManage(conversation, viewer))
    )
      throw new AccessDeniedError();
    return conversation;
  }

  async function requireManaged(tx: DatabaseExecutor, viewer: Viewer, id: string) {
    return claimConversationChange(tx, await managedConversation(tx, viewer, id));
  }

  return {
    async listConversations(selectedConversationId?: string) {
      return read(async (tx) => {
        const { viewer, context, actor } = await authenticate(tx);
        const rows = await tx
          .select()
          .from(messagingConversations)
          .where(
            and(
              visibleConversations(tx, scope),
              or(
                isNull(messagingConversations.subjectEntityId),
                selectedConversationId
                  ? eq(messagingConversations.id, selectedConversationId)
                  : undefined,
              ),
            ),
          )
          .orderBy(asc(messagingConversations.createdAt), asc(messagingConversations.id));
        const ids = rows.map((row) => row.id);
        const subjectIds = rows.flatMap((row) =>
          row.subjectEntityId ? [row.subjectEntityId] : [],
        );
        const subjects = subjectIds.length
          ? await tx
              .select({
                entityId: subject.entityId,
                entityType: subject.entityType,
                accessEntityId: subject.accessEntityId,
                title: subject.title,
                canPost: sql<boolean>`(${context.readable(subject.entityId, "comment")}
                  AND ${unarchivedCondition(subject.organizationId, subject.entityId)})`,
              })
              .from(subject)
              .where(
                and(
                  eq(subject.organizationId, scope.organizationId),
                  inArray(subject.entityId, subjectIds),
                ),
              )
          : [];
        const byConversation = await activeMembers(tx, ids, scope, true);
        const connections = ids.length
          ? await tx
              .select({
                conversationId: messagingConnections.conversationId,
                organizationId: messagingConnections.organizationId,
              })
              .from(messagingConnections)
              .where(
                and(
                  inArray(messagingConnections.conversationId, ids),
                  isNull(messagingConnections.disconnectedAt),
                ),
              )
          : [];
        // The viewer's own sidebar sections. Nobody else's placement is read. A hidden
        // conversation shows again once a message arrives after it was hidden.
        const placements = ids.length
          ? await tx
              .select({
                conversationId: messagingParticipants.conversationId,
                sectionId: messagingParticipants.sidebarSectionId,
                hidden: sql<boolean>`(${messagingParticipants.sidebarHiddenAt} IS NOT NULL
                  AND NOT EXISTS (SELECT 1 FROM ${messagingMessages}
                    WHERE ${messagingMessages.conversationId} = ${messagingParticipants.conversationId}
                      AND ${messagingMessages.createdAt} > ${messagingParticipants.sidebarHiddenAt}))`,
              })
              .from(messagingParticipants)
              .where(
                and(
                  inArray(messagingParticipants.conversationId, ids),
                  eq(messagingParticipants.actorEntityId, actor.entityId),
                  isNull(messagingParticipants.leftAt),
                ),
              )
          : [];
        const organizationIds = [
          ...new Set([
            ...rows.map((row) => row.organizationId),
            ...connections.map((connection) => connection.organizationId),
          ]),
        ];
        const organizations = organizationIds.length
          ? await tx
              .select({ id: organization.id, name: organization.name })
              .from(organization)
              .where(inArray(organization.id, organizationIds))
              .orderBy(asc(organization.name), asc(organization.id))
          : [];
        return rows.map((row) => {
          const discussion = subjects.find((record) => record.entityId === row.subjectEntityId);
          const discussionSubject = discussion ? subjectView(discussion) : null;
          const members = byConversation.get(row.id) ?? [];
          const connectedIds = new Set(
            connections
              .filter((connection) => connection.conversationId === row.id)
              .map((connection) => connection.organizationId),
          );
          const channelOrganizations = organizations
            .filter((org) => org.id === row.organizationId || connectedIds.has(org.id))
            .map((org) => ({
              ...org,
              host: org.id === row.organizationId,
              own: org.id === scope.organizationId,
            }));
          const placement = placements.find((item) => item.conversationId === row.id);
          return {
            ...conversationView(row),
            subject: discussionSubject,
            canPost: row.subjectEntityId ? !!discussion?.canPost : true,
            organizations: channelOrganizations,
            partner: channelOrganizations.some((org) => !org.own),
            name:
              discussionSubject?.title ??
              displayName(
                row.name,
                members.filter((participant) => participant.userId !== scope.userId),
              ),
            members: members.map(
              ({
                actorId,
                type,
                userId,
                agentId,
                ownerUserId,
                name,
                image,
                avatar,
                organizationId,
              }) => ({
                actorId,
                type,
                userId,
                agentId,
                ownerUserId,
                name,
                image,
                avatar,
                organizationId,
                external: organizationId !== scope.organizationId,
              }),
            ),
            joined: members.some((participant) => participant.userId === scope.userId),
            sidebarSectionId: placement?.sectionId ?? null,
            sidebarHidden: placement?.hidden ?? false,
            canShare: canShare(row, viewer, connectedIds.has(scope.organizationId)),
            canManage: canManage(row, viewer),
            canDelete: canDelete(row, viewer),
          };
        });
      });
    },

    async createConversation(input: CreateConversationInput) {
      if (scope.actorEntityId) throw new AccessDeniedError();
      return db.transaction(async (tx) => {
        const { actor } = await authenticate(tx);
        if (
          input.kind === "agent_dm" &&
          ((input.emails?.length ?? 0) !== 0 || input.agentIds?.length !== 1)
        )
          throw new ValidationError("An agent DM requires exactly one owned agent and no people.");
        if (input.kind === "dm" && input.agentIds?.length)
          throw new ValidationError("Use an agent DM to message your agent.");
        const people = await recipients(tx, scope, input.emails ?? []);
        const selected = [...people, ...(await ownedAgents(tx, scope, input.agentIds ?? []))];
        const values = validateCreate(input, selected.length);
        const dmKey = isDirectConversation(input.kind)
          ? directMessageKey(
              scope.organizationId,
              [actor.entityId, selected[0]!.entityId],
              input.kind,
            )
          : null;
        let conversation: typeof messagingConversations.$inferSelect | undefined;
        while (!conversation) {
          [conversation] = await tx
            .insert(messagingConversations)
            .values({
              organizationId: scope.organizationId,
              createdBy: scope.userId,
              kind: input.kind,
              dmKey,
              ...values,
            })
            .onConflictDoNothing()
            .returning();
          if (conversation) break;
          const [existing] = await tx
            .select()
            .from(messagingConversations)
            .where(eq(messagingConversations.dmKey, dmKey!));
          if (existing) {
            // Starting a DM the person hid brings it back to their sidebar.
            const shown = await tx
              .update(messagingParticipants)
              .set({ sidebarHiddenAt: null })
              .where(
                and(
                  eq(messagingParticipants.conversationId, existing.id),
                  eq(messagingParticipants.actorEntityId, actor.entityId),
                  isNotNull(messagingParticipants.sidebarHiddenAt),
                ),
              )
              .returning({ conversationId: messagingParticipants.conversationId });
            if (shown.length) sidebarChanged(tx, scope.organizationId, actor.entityId);
            return conversationView(existing);
          }
        }
        await writeMembers(
          tx,
          conversation.id,
          [{ ...actor, organizationId: scope.organizationId }, ...selected],
          "join",
        );
        changed(tx, conversation.id);
        return conversationView(conversation);
      });
    },

    /**
     * Adds people from this workspace, or from a partner organization the channel is shared
     * with. Partner people join at once: their organization's connection is the consent.
     */
    async addMembers(conversationId: string, emails: string[]) {
      if (scope.actorEntityId) throw new AccessDeniedError();
      return db.transaction(async (tx) => {
        const { viewer } = await authenticate(tx);
        await requireManaged(tx, viewer, conversationId);
        const selected = await recipients(
          tx,
          scope,
          emails,
          await sharedOrganizationIds(tx, conversationId),
        );
        const own = selected.filter((person) => person.organizationId === scope.organizationId);
        const partners = selected.filter(
          (person) => person.organizationId !== scope.organizationId,
        );
        const added = [
          ...(await writeMembers(tx, conversationId, own, "join")),
          ...(await writeMembers(tx, conversationId, partners, "consent")),
        ];
        if (added.length) changed(tx, conversationId, true);
        return { added: added.length };
      });
    },

    async removeMember(conversationId: string, actorId: string) {
      if (scope.actorEntityId) throw new AccessDeniedError();
      return db.transaction(async (tx) => {
        const { actor, viewer } = await authenticate(tx);
        const conversation = await requireManaged(tx, viewer, conversationId);
        if (isDirectConversation(conversation.kind) || actorId === actor.entityId)
          throw new AccessDeniedError();
        const [target] = await tx
          .select({ userId: actors.userId })
          .from(messagingParticipants)
          .innerJoin(actors, eq(actors.entityId, messagingParticipants.actorEntityId))
          .innerJoin(
            member,
            and(eq(member.userId, actors.userId), eq(member.organizationId, actors.organizationId)),
          )
          .where(
            and(
              eq(messagingParticipants.conversationId, conversationId),
              eq(messagingParticipants.actorEntityId, actorId),
              eq(messagingParticipants.actorType, "human"),
              eq(messagingParticipants.organizationId, conversation.organizationId),
              isNull(messagingParticipants.leftAt),
            ),
          );
        if (!target || target.userId === conversation.createdBy || target.userId === scope.userId)
          throw new AccessDeniedError();
        const accessRevoked = conversation.kind !== "channel" || conversation.private;
        await endParticipation(
          tx,
          and(
            eq(messagingParticipants.conversationId, conversationId),
            eq(messagingParticipants.actorEntityId, actorId),
          ),
        );
        changed(tx, conversationId, true);
        effectsFor(tx).hint({
          audience: realtimeKeys.user(target.userId!),
          domain: accessRevoked ? "access" : "messaging",
        });
        return { removed: true, accessRevoked };
      });
    },

    async addAgent(conversationId: string, agentId: string) {
      if (scope.actorEntityId) throw new AccessDeniedError();
      return db.transaction(async (tx) => {
        const { context } = await authenticate(tx);
        const conversation = await loadConversation(tx, scope, conversationId);
        if (conversation.kind === "agent_dm") throw new AccessDeniedError();
        await requireDiscussionPost(context, conversation);
        if (conversation.kind === "dm")
          throw new ValidationError("Start a direct conversation with the agent instead.");
        const [agent] = await ownedAgents(tx, scope, [agentId]);
        const added = await writeMembers(tx, conversationId, [agent!], "join");
        if (added.length) changed(tx, conversationId);
        return { actorId: agent!.entityId };
      });
    },

    async removeAgent(conversationId: string, agentActorId: string) {
      if (scope.actorEntityId) throw new AccessDeniedError();
      return db.transaction(async (tx) => {
        const { context } = await authenticate(tx);
        const conversation = await loadConversation(tx, scope, conversationId);
        if (isDirectConversation(conversation.kind)) throw new AccessDeniedError();
        await requireDiscussionPost(context, conversation);
        const removed = await endParticipation(
          tx,
          and(
            eq(messagingParticipants.conversationId, conversationId),
            eq(messagingParticipants.actorEntityId, agentActorId),
            eq(messagingParticipants.actorType, "agent"),
            isNull(messagingParticipants.leftAt),
            inArray(
              messagingParticipants.actorEntityId,
              tx
                .select({ id: actors.entityId })
                .from(actors)
                .innerJoin(userAgents, eq(userAgents.id, actors.userAgentId))
                .where(eq(userAgents.userId, scope.userId)),
            ),
          ),
        );
        if (!removed.length) throw new AccessDeniedError();
        changed(tx, conversationId);
        return { removed: true };
      });
    },

    async joinConversation(conversationId: string) {
      if (scope.actorEntityId) throw new AccessDeniedError();
      return db.transaction(async (tx) => {
        const { actor } = await authenticate(tx);
        const conversation = await loadConversation(tx, scope, conversationId);
        if (conversation.kind === "discussion" || conversation.kind === "agent_dm")
          throw new AccessDeniedError();
        const changed =
          (
            await writeMembers(
              tx,
              conversationId,
              [{ ...actor, organizationId: scope.organizationId }],
              "join",
            )
          ).length > 0;
        if (changed)
          effectsFor(tx).hint({
            audience: realtimeKeys.conversation(conversationId),
            domain: "messaging",
          });
        return { joined: true, changed };
      });
    },

    async leaveConversation(conversationId: string, newOwnerUserId?: string) {
      if (scope.actorEntityId) throw new AccessDeniedError();
      return db.transaction(async (tx) => {
        const { actor, viewer } = await authenticate(tx);
        const conversation = await claimConversationChange(
          tx,
          await loadConversation(tx, scope, conversationId),
        );
        const plan = leavePlan(conversation, viewer, newOwnerUserId);
        if (plan === "transfer") await setOwner(tx, conversation, newOwnerUserId!);
        if (plan === "blocked")
          throw leaveBlocked(await hasOtherPerson(tx, conversationId, scope.userId));
        await writeMembers(
          tx,
          conversationId,
          [{ ...actor, organizationId: scope.organizationId }],
          "leave",
        );
        changed(tx, conversationId, true);
        effectsFor(tx).hint({ audience: realtimeKeys.user(scope.userId), domain: "messaging" });
        return { left: true };
      });
    },

    async transferOwnership(conversationId: string, userId: string) {
      return db.transaction(async (tx) => {
        const { viewer } = await authenticate(tx);
        const conversation = await requireManaged(tx, viewer, conversationId);
        await setOwner(tx, conversation, userId);
        if (conversation.createdBy !== userId) changed(tx, conversationId, true);
        return { ownerUserId: userId };
      });
    },

    async deleteImpact(conversationId: string) {
      return read(async (tx) => {
        const { context, viewer } = await authenticate(tx);
        await managedConversation(tx, viewer, conversationId, true);
        const [row] = await tx
          .select({ linkedWork: countDistinct(messageEntityReferences.entityId) })
          .from(messageEntityReferences)
          .where(
            and(
              eq(messageEntityReferences.conversationId, conversationId),
              context.readable(messageEntityReferences.entityId),
            ),
          );
        return { linkedWork: row?.linkedWork ?? 0 };
      });
    },

    async deleteConversation(conversationId: string) {
      return db.transaction(async (tx) => {
        const { viewer } = await authenticate(tx);
        const conversation = await claimConversationChange(
          tx,
          await managedConversation(tx, viewer, conversationId, true),
        );
        await withRemovalHints(tx, [conversation], () =>
          tx.delete(messagingConversations).where(eq(messagingConversations.id, conversationId)),
        );
        return { deleted: true };
      });
    },

    async listManagedConversations() {
      if (scope.actorEntityId) throw new AccessDeniedError();
      return read(async (tx) => {
        const { viewer } = await authenticate(tx);
        if (!viewer.admin) throw new AccessDeniedError();
        const rows = await tx
          .select({
            id: messagingConversations.id,
            kind: messagingConversations.kind,
            name: messagingConversations.name,
            private: messagingConversations.private,
            createdAt: messagingConversations.createdAt,
            ownerUserId: messagingConversations.createdBy,
            ownerName: user.name,
          })
          .from(messagingConversations)
          .innerJoin(user, eq(user.id, messagingConversations.createdBy))
          .where(
            and(
              eq(messagingConversations.organizationId, scope.organizationId),
              ne(messagingConversations.kind, "dm"),
              ne(messagingConversations.kind, "agent_dm"),
              ne(messagingConversations.kind, "discussion"),
            ),
          )
          .orderBy(asc(messagingConversations.createdAt), asc(messagingConversations.id));
        const byConversation = await activeMembers(
          tx,
          rows.map((row) => row.id),
          scope,
        );
        return rows.map((row) => {
          const members = (byConversation.get(row.id) ?? []).map(
            ({ actorId, type, userId, name, image, avatar }) => ({
              actorId,
              type,
              userId,
              name,
              image,
              avatar,
            }),
          );
          return {
            ...row,
            name: displayName(row.name, members),
            members,
          };
        });
      });
    },
  };
}
