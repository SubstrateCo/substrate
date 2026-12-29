import { isDirectConversation, type ConversationKind } from "@substrate/contracts/messaging/input";
import { canManage, canRemovePerson } from "@substrate/contracts/messaging/permissions";
import { realtimeKeys } from "@substrate/contracts/realtime";
import { discussionTypes, type EntityType } from "@substrate/contracts/records";
import type { RecordArchiveState } from "@substrate/contracts/workspace";

import { actors } from "../../../core/actors/schema";
import { user } from "../../../core/authentication/schema";
import { effectsFor } from "../../../core/effects";
import { unarchivedCondition } from "../../../core/entities/archive";
import { entities } from "../../../core/entities/schema";
import { inTransaction, type DatabaseExecutor } from "../../../core/executor";
import { humanAdminActors } from "../../../core/organizations/roles";
import { member, organization } from "../../../core/organizations/schema";
import { RepositoryContext } from "../../../core/repository-context";
import type { SessionIdentity } from "../../../core/session/identity";
import type { MessagingReader, MessagingSessionResolver } from "../../../core/session/messaging";
import { AccessDeniedError, ValidationError } from "../../../errors";
import { recordActivity } from "../../activity/activity";
import { messageEntityReferences } from "../../context/schema";
import { membershipHints, withRemovalHints } from "../../realtime/routing";
import { resourceRepository } from "../../resources/repository";
import {
  claimConversationChange,
  loadConversation,
  sharedOrganizationIds,
  visibleConversations,
  type Conversation,
} from "../access";
import { conversationName } from "../channel-record";
import { archiveChannel, deleteChannel } from "../channels";
import { messagingChannels } from "../channels.schema";
import { requireDiscussionPost } from "../discussions";
import {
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
import {
  activeMembers,
  endParticipation,
  hasOtherPerson,
  memberCounts,
  setOwner,
  writeMembers,
  type MemberActor,
} from "./members";
import { ownedAgentIds, ownedAgents, recipients } from "./recipients";
import { sidebarDetails } from "./sidebar-details";
import {
  and,
  asc,
  countDistinct,
  eq,
  getTableColumns,
  inArray,
  isNotNull,
  isNull,
  ne,
  or,
  sql,
} from "drizzle-orm";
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
  /**
   * Hints a change of who takes part in a conversation (see `membershipHints`). `management`
   * changes also reach the admins of a private conversation's workspace, whose managed list shows
   * its member count; a public channel's readers already include every member of the workspace.
   */
  async function changed(
    tx: DatabaseExecutor,
    conversation: Conversation,
    people: { joined?: MemberActor[]; left?: MemberActor[] } = {},
    management = false,
  ) {
    const effects = effectsFor(tx);
    for (const hint of membershipHints(conversation, people)) effects.hint(hint);
    if (!management || (conversation.kind === "channel" && !conversation.private)) return;
    for (const admin of await humanAdminActors(tx, [conversation.organizationId]))
      effects.hint({
        audience: realtimeKeys.actor(admin.organizationId, admin.actorId),
        domain: "messaging",
        scope: "members",
        conversationId: conversation.id,
      });
  }

  const human = (entityId: string, organizationId: string): MemberActor => ({
    entityId,
    organizationId,
    type: "human",
  });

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

  function memberView(
    member: Awaited<ReturnType<typeof activeMembers>> extends Map<string, (infer Member)[]>
      ? Member
      : never,
  ) {
    const {
      actorId,
      type,
      userId,
      agentId,
      ownerUserId,
      name,
      image,
      avatar,
      provider,
      organizationId,
    } = member;
    return {
      actorId,
      type,
      userId,
      agentId,
      ownerUserId,
      name,
      image,
      avatar,
      provider,
      organizationId,
      external: organizationId !== scope.organizationId,
    };
  }

  async function requireManaged(tx: DatabaseExecutor, viewer: Viewer, id: string) {
    return claimConversationChange(tx, await managedConversation(tx, viewer, id));
  }

  async function humanMembershipChange<T>(
    change: (
      tx: DatabaseExecutor,
      session: Awaited<ReturnType<MessagingSessionResolver>>,
    ) => Promise<T>,
  ) {
    if (scope.actorEntityId) throw new AccessDeniedError();
    return inTransaction(db, async (tx) => change(tx, await authenticate(tx)));
  }

  return {
    /** The Messages list, or only the selected conversation, which may be a record discussion. */
    listConversations(selectedConversationId?: string, state: RecordArchiveState = "active") {
      return read(async (tx) => {
        const { viewer, context, actor } = await authenticate(tx);
        const channel = alias(entities, "channel_entity");
        const lifecycle =
          state === "archived" ? isNotNull(channel.archivedAt) : isNull(channel.archivedAt);
        const rows = await tx
          .select({
            ...getTableColumns(messagingConversations),
            name: sql<
              string | null
            >`CASE WHEN ${messagingConversations.kind} = 'channel' THEN ${channel.title} ELSE ${messagingConversations.name} END`,
            archived: sql<boolean>`${channel.archivedAt} IS NOT NULL`,
          })
          .from(messagingConversations)
          .leftJoin(
            channel,
            and(
              eq(channel.organizationId, messagingConversations.organizationId),
              eq(channel.entityId, messagingConversations.channelEntityId),
            ),
          )
          .where(
            and(
              visibleConversations(tx, scope),
              selectedConversationId
                ? eq(messagingConversations.id, selectedConversationId)
                : isNull(messagingConversations.subjectEntityId),
              selectedConversationId || state === "all" ? undefined : lifecycle,
            ),
          )
          .orderBy(asc(messagingConversations.createdAt), asc(messagingConversations.id));
        const ids = rows.map((row) => row.id);
        const subjectIds = rows.flatMap((row) =>
          row.subjectEntityId ? [row.subjectEntityId] : [],
        );
        const channelIds = rows.flatMap((row) => (row.kind === "channel" ? [row.id] : []));
        const [subjects, byConversation, counts, connections, placements] = await Promise.all([
          subjectIds.length
            ? tx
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
            : Promise.resolve([]),
          activeMembers(tx, ids, scope, true, true),
          memberCounts(tx, channelIds, scope.userId),
          ids.length
            ? tx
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
            : Promise.resolve([]),
          ids.length
            ? tx
                .select({
                  conversationId: messagingParticipants.conversationId,
                  sectionId: messagingParticipants.sidebarSectionId,
                  sortKey: messagingParticipants.sidebarSortKey,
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
            : Promise.resolve([]),
        ]);
        const organizationIds = [
          ...new Set([
            ...rows.map((row) => row.organizationId),
            ...connections.map((connection) => connection.organizationId),
          ]),
        ];
        const organizations = organizationIds.length
          ? await tx
              .select({ id: organization.id, name: organization.name, logo: organization.logo })
              .from(organization)
              .where(inArray(organization.id, organizationIds))
              .orderBy(asc(organization.name), asc(organization.id))
          : [];
        const details = sidebarDetails(placements, connections);
        return rows.map((row) => {
          const discussion = subjects.find((record) => record.entityId === row.subjectEntityId);
          const discussionSubject = discussion ? subjectView(discussion) : null;
          const members = byConversation.get(row.id) ?? [];
          const { placement, connectedIds } = details(row.id);
          const channelOrganizations = organizations
            .filter((org) => org.id === row.organizationId || connectedIds.has(org.id))
            .map((org) => ({
              ...org,
              host: org.id === row.organizationId,
              own: org.id === scope.organizationId,
            }));
          return {
            ...conversationView(row),
            archived: row.archived,
            subject: discussionSubject,
            canPost: !row.archived && (row.subjectEntityId ? !!discussion?.canPost : true),
            organizations: channelOrganizations,
            partner: channelOrganizations.some((org) => !org.own),
            name:
              discussionSubject?.title ??
              displayName(
                row.name,
                members.filter((participant) => participant.userId !== scope.userId),
              ),
            members: members.map(memberView),
            memberCount: counts.get(row.id)?.count ?? members.length,
            joined:
              counts.get(row.id)?.joined ??
              members.some((participant) => participant.userId === scope.userId),
            sidebarSectionId: placement?.sectionId ?? null,
            sidebarSortKey: placement?.sortKey ?? null,
            sidebarHidden: placement?.hidden ?? false,
            canShare: canShare(row, viewer, connectedIds.has(scope.organizationId)),
            canManage: canManage(row, viewer),
            canDelete: canDelete(row, viewer),
            canArchive: row.kind === "channel" && canManage(row, viewer),
          };
        });
      });
    },

    /** Every live member of one conversation the reader can see. */
    listMembers(conversationId: string) {
      return read(async (tx) => {
        await authenticate(tx);
        await loadConversation(tx, scope, conversationId);
        const members = await activeMembers(tx, [conversationId], scope, true);
        return (members.get(conversationId) ?? []).map(memberView);
      });
    },

    async createConversation(
      input: CreateConversationInput,
      origin?: { actorEntityId: string; turnId?: string },
    ) {
      if (scope.actorEntityId) throw new AccessDeniedError();
      return inTransaction(db, async (tx) => {
        const { actor, context } = await authenticate(tx);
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
        const creator = origin
          ? new RepositoryContext(tx, { ...context.scope, ...origin })
          : context;
        const channel =
          input.kind === "channel"
            ? await creator.createEntity("channel", { title: values.name! })
            : undefined;
        if (channel)
          await tx.insert(messagingChannels).values({
            organizationId: scope.organizationId,
            entityId: channel.entityId,
          });
        if (channel)
          await recordActivity(creator, { entityId: channel.entityId, action: "created" }, channel);
        const dmKey = isDirectConversation(input.kind)
          ? directMessageKey(
              scope.organizationId,
              [actor.entityId, selected[0]!.entityId],
              input.kind,
            )
          : null;
        let conversation: typeof messagingConversations.$inferSelect | undefined;
        while (!conversation) {
          if (dmKey) {
            const [existing] = await tx
              .select({
                conversation: messagingConversations,
                hiddenAt: messagingParticipants.sidebarHiddenAt,
              })
              .from(messagingConversations)
              .leftJoin(
                messagingParticipants,
                and(
                  eq(messagingParticipants.conversationId, messagingConversations.id),
                  eq(messagingParticipants.actorEntityId, actor.entityId),
                ),
              )
              .where(eq(messagingConversations.dmKey, dmKey));
            if (existing) {
              if (existing.hiddenAt) {
                const shown = await tx
                  .update(messagingParticipants)
                  .set({ sidebarHiddenAt: null })
                  .where(
                    and(
                      eq(messagingParticipants.conversationId, existing.conversation.id),
                      eq(messagingParticipants.actorEntityId, actor.entityId),
                      isNotNull(messagingParticipants.sidebarHiddenAt),
                    ),
                  )
                  .returning({ conversationId: messagingParticipants.conversationId });
                if (shown.length) sidebarChanged(tx, scope.organizationId, actor.entityId);
              }
              return conversationView(existing.conversation);
            }
          }
          // A concurrent DM creator may win after the lookup. Read its row on the next pass.
          [conversation] = await tx
            .insert(messagingConversations)
            .values({
              organizationId: scope.organizationId,
              createdBy: scope.userId,
              kind: input.kind,
              dmKey,
              ...values,
              id: channel?.entityId,
              channelEntityId: channel?.entityId,
              name: channel ? null : values.name,
            })
            .onConflictDoNothing({
              target: messagingConversations.dmKey,
              where: isNotNull(messagingConversations.dmKey),
            })
            .returning();
        }
        await writeMembers(
          tx,
          conversation.id,
          [{ ...actor, organizationId: scope.organizationId }, ...selected],
          "join",
        );
        await changed(tx, conversation);
        return conversationView({
          ...conversation,
          name: channel ? channel.title : conversation.name,
        });
      });
    },

    setChannelArchived(conversationId: string, archived: boolean) {
      return inTransaction(db, async (tx) => {
        const { context, viewer } = await authenticate(tx);
        const conversation = await managedConversation(tx, viewer, conversationId);
        if (conversation.kind !== "channel") throw new ValidationError("Choose a channel.");
        await context.requireStructuralAccess(conversationId, "owner");
        await archiveChannel(context, conversationId, archived);
        return { archived };
      });
    },

    /**
     * Adds people from this workspace, or from a partner organization the channel is shared
     * with. Partner people join at once: their organization's connection is the consent.
     */
    async addMembers(conversationId: string, emails: string[]) {
      return humanMembershipChange(async (tx, { viewer }) => {
        const conversation = await requireManaged(tx, viewer, conversationId);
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
        if (added.length)
          await changed(
            tx,
            conversation,
            {
              joined: added.map((row) => ({
                entityId: row.actorEntityId,
                organizationId: row.organizationId,
                type: row.actorType,
              })),
            },
            true,
          );
        return { added: added.length };
      });
    },

    async removeMember(conversationId: string, actorId: string) {
      return humanMembershipChange(async (tx, { actor, viewer }) => {
        const conversation = await requireManaged(tx, viewer, conversationId);
        if (actorId === actor.entityId) throw new AccessDeniedError();
        const [target] = await tx
          .select({
            userId: actors.userId,
            type: actors.type,
            organizationId: messagingParticipants.organizationId,
          })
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
        if (
          !target ||
          !canRemovePerson(
            { ...conversation, canManage: canManage(conversation, viewer) },
            scope.userId,
            target,
          )
        )
          throw new AccessDeniedError();
        const accessRevoked = conversation.kind !== "channel" || conversation.private;
        await endParticipation(
          tx,
          and(
            eq(messagingParticipants.conversationId, conversationId),
            eq(messagingParticipants.actorEntityId, actorId),
          ),
        );
        await changed(
          tx,
          conversation,
          { left: [human(actorId, conversation.organizationId)] },
          true,
        );
        effectsFor(tx).hint({
          audience: realtimeKeys.user(target.userId!),
          domain: accessRevoked ? "access" : "messaging",
        });
        return { removed: true, accessRevoked };
      });
    },

    async addAgent(conversationId: string, agentId: string) {
      return humanMembershipChange(async (tx, { context }) => {
        const conversation = await loadConversation(tx, scope, conversationId);
        if (conversation.kind === "agent_dm") throw new AccessDeniedError();
        await requireDiscussionPost(context, conversation);
        if (conversation.kind === "dm")
          throw new ValidationError("Start a direct conversation with the agent instead.");
        const [agent] = await ownedAgents(tx, scope, [agentId]);
        const added = await writeMembers(tx, conversationId, [agent!], "join");
        if (added.length) await changed(tx, conversation);
        return { actorId: agent!.entityId };
      });
    },

    async removeAgent(conversationId: string, agentActorId: string) {
      return humanMembershipChange(async (tx, { context }) => {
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
            inArray(messagingParticipants.actorEntityId, ownedAgentIds(tx, scope.userId)),
          ),
        );
        if (!removed.length) throw new AccessDeniedError();
        await changed(tx, conversation);
        return { removed: true };
      });
    },

    async joinConversation(conversationId: string) {
      return humanMembershipChange(async (tx, { actor }) => {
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
          for (const hint of membershipHints(conversation, {
            joined: [human(actor.entityId, scope.organizationId)],
          }))
            effectsFor(tx).hint(hint);
        return { joined: true, changed };
      });
    },

    async leaveConversation(conversationId: string, newOwnerUserId?: string) {
      return humanMembershipChange(async (tx, { actor, viewer }) => {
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
        await changed(
          tx,
          conversation,
          { left: [human(actor.entityId, scope.organizationId)] },
          true,
        );
        effectsFor(tx).hint({ audience: realtimeKeys.user(scope.userId), domain: "messaging" });
        return { left: true };
      });
    },

    transferOwnership(conversationId: string, userId: string) {
      return inTransaction(db, async (tx) => {
        const { viewer } = await authenticate(tx);
        const conversation = await requireManaged(tx, viewer, conversationId);
        await setOwner(tx, conversation, userId);
        if (conversation.createdBy !== userId) await changed(tx, conversation, {}, true);
        return { ownerUserId: userId };
      });
    },

    deleteImpact(conversationId: string) {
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

    deleteConversation(conversationId: string) {
      return inTransaction(db, async (tx) => {
        const { viewer, context } = await authenticate(tx);
        let conversation = await managedConversation(tx, viewer, conversationId, true);
        if (conversation.kind === "channel") {
          if (canManage(conversation, viewer)) {
            await context.requireStructuralAccess(conversationId, "owner");
            await deleteChannel(context, conversationId);
          } else
            await resourceRepository(context).manage({
              organizationId: scope.organizationId,
              entityId: conversationId,
              type: "channel",
              action: "delete",
            });
          return { deleted: true };
        }
        conversation = await claimConversationChange(tx, conversation);
        await withRemovalHints(
          tx,
          [conversation],
          () =>
            tx.delete(messagingConversations).where(eq(messagingConversations.id, conversationId)),
          { deleted: true },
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
            name: conversationName(),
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
        const counts = await memberCounts(
          tx,
          rows.map((row) => row.id),
          scope.userId,
        );
        const unnamed = await activeMembers(
          tx,
          rows.flatMap((row) => (row.name ? [] : [row.id])),
          scope,
        );
        return rows.map((row) => ({
          ...row,
          name: displayName(row.name, unnamed.get(row.id) ?? []),
          memberCount: counts.get(row.id)?.count ?? 0,
        }));
      });
    },

    /** The members of one conversation in the managed list, which loads them on demand. */
    async listManagedMembers(conversationId: string) {
      if (scope.actorEntityId) throw new AccessDeniedError();
      return read(async (tx) => {
        const { viewer } = await authenticate(tx);
        if (!viewer.admin) throw new AccessDeniedError();
        const [managed] = await tx
          .select({ id: messagingConversations.id })
          .from(messagingConversations)
          .where(
            and(
              eq(messagingConversations.id, conversationId),
              eq(messagingConversations.organizationId, scope.organizationId),
              inArray(messagingConversations.kind, ["channel", "group"]),
            ),
          );
        if (!managed) throw new AccessDeniedError();
        const members = await activeMembers(tx, [conversationId], scope);
        return (members.get(conversationId) ?? []).map(
          ({ actorId, type, userId, name, image, avatar, provider }) => ({
            actorId,
            type,
            userId,
            name,
            image,
            avatar,
            provider,
          }),
        );
      });
    },
  };
}
