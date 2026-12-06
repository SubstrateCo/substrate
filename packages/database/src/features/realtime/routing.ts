import {
  realtimeKeys,
  realtimeTaskLimit,
  recordHint,
  type RecordAspect,
} from "@substrate/contracts/realtime";
import type { RealtimeAudience, RealtimeHint } from "@substrate/contracts/realtime";
import type { EntityType } from "@substrate/contracts/records";

import { actors } from "../../core/actors/schema";
import { userAgents } from "../../core/actors/user-agents.schema";
import { user } from "../../core/authentication/schema";
import { effectsFor } from "../../core/effects";
import { entities } from "../../core/entities/schema";
import type { DatabaseExecutor } from "../../core/executor";
import { humanAdminActors } from "../../core/organizations/roles";
import { member } from "../../core/organizations/schema";
import { entityReaders } from "../../core/permissions/visibility";
import { agentRequests } from "../agent-work/requests/requests.schema";
import type { MemberActor } from "../messaging/conversations/members";
import {
  messagingConversations,
  messagingMessages,
  messagingParticipants,
} from "../messaging/schema";
import { notifications } from "../notifications/schema";
import {
  and,
  eq,
  exists,
  inArray,
  isNotNull,
  isNull,
  notInArray,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

export async function profileRefreshHints(
  db: DatabaseExecutor,
  userId: string,
): Promise<RealtimeHint[]> {
  const organizations = await db
    .select({ id: member.organizationId })
    .from(member)
    .where(eq(member.userId, userId));
  const own = organizations.map(({ id }) => id);
  const viewer = alias(messagingParticipants, "viewer");
  const conversations = await db
    .selectDistinct({ id: messagingParticipants.conversationId })
    .from(messagingParticipants)
    .innerJoin(actors, eq(actors.entityId, messagingParticipants.actorEntityId))
    .innerJoin(
      messagingConversations,
      eq(messagingConversations.id, messagingParticipants.conversationId),
    )
    .where(
      and(
        eq(actors.userId, userId),
        or(
          notInArray(messagingConversations.organizationId, own),
          exists(
            db
              .select({ id: viewer.actorEntityId })
              .from(viewer)
              .where(
                and(
                  eq(viewer.conversationId, messagingParticipants.conversationId),
                  isNull(viewer.leftAt),
                  notInArray(viewer.organizationId, own),
                ),
              ),
          ),
        ),
      ),
    );
  return [
    { audience: realtimeKeys.user(userId), domain: "profile" },
    ...organizations.map(({ id }) => ({
      audience: realtimeKeys.organization(id),
      domain: "profile" as const,
    })),
    ...conversations.map(({ id }) => ({
      audience: realtimeKeys.conversation(id),
      domain: "profile" as const,
    })),
  ];
}

export async function agentRefreshHints(
  db: DatabaseExecutor,
  userId: string,
): Promise<RealtimeHint[]> {
  const organizations = await db
    .selectDistinct({ id: actors.organizationId })
    .from(actors)
    .innerJoin(userAgents, eq(userAgents.id, actors.userAgentId))
    .where(eq(userAgents.userId, userId));
  return [
    { audience: realtimeKeys.user(userId), domain: "agents" },
    ...organizations.map(({ id }) => ({
      audience: realtimeKeys.organization(id),
      domain: "profile" as const,
    })),
  ];
}

/**
 * One hint per person who reads the record now, by actor. Call it inside the write, before a
 * delete ends the record: after commit an entity audience would reach no one. While the record
 * stays, hint `realtimeKeys.entity(organizationId, entityId)` instead, which costs no read here.
 */
export async function readerHints(
  db: DatabaseExecutor,
  organizationId: string,
  entityId: string,
  hint: (audience: Readonly<RealtimeAudience>) => RealtimeHint,
): Promise<RealtimeHint[]> {
  const readers = await db.execute<{ entity_id: string }>(entityReaders(organizationId, entityId));
  return readers.map((reader) => hint(realtimeKeys.actor(organizationId, reader.entity_id)));
}

export function workHint(
  organizationId: string,
  projectId: string,
  taskIds: string[] = [],
  domain: "tasks" | "context" = "tasks",
): RealtimeHint {
  const hint: Extract<RealtimeHint, { domain: "tasks" | "context" }> = {
    audience: realtimeKeys.entity(organizationId, projectId),
    domain,
    projectId,
  };
  const tasks = [...new Set(taskIds)].sort();
  if (tasks.length && tasks.length <= realtimeTaskLimit) hint.taskIds = tasks;
  return hint;
}

/**
 * A record's own discussion or attachments changed: its readers refresh the record, through its
 * container, in the work and context views.
 */
export function recordChangeHints(
  organizationId: string,
  record: { entityId: string; entityType: EntityType; accessEntityId: string },
  aspects: RecordAspect[] = ["attachments", "activity"],
): RealtimeHint[] {
  return [recordHint(organizationId, record, aspects)];
}

interface WorkRecord {
  entityId: string;
  projectEntityId: string;
}

interface ContextRecord {
  entityId: string;
  entityType: EntityType;
  accessEntityId: string;
}

function projectHints(
  organizationId: string,
  records: WorkRecord[],
  domain: "tasks" | "context",
): RealtimeHint[] {
  const projects = new Map<string, string[] | null>();
  for (const { entityId, projectEntityId } of records) {
    const tasks = projects.get(projectEntityId);
    if (entityId === projectEntityId || tasks === null) projects.set(projectEntityId, null);
    else projects.set(projectEntityId, [...(tasks ?? []), entityId]);
  }
  return [...projects].map(([projectId, taskIds]) =>
    workHint(organizationId, projectId, taskIds ?? [], domain),
  );
}

export async function workChangeHints(
  db: DatabaseExecutor,
  organizationId: string,
  entityIds: string[],
): Promise<RealtimeHint[]> {
  if (!entityIds.length) return [];
  const rows = await db
    .select({ entityId: entities.entityId, projectEntityId: entities.accessEntityId })
    .from(entities)
    .where(
      and(
        eq(entities.organizationId, organizationId),
        inArray(entities.entityId, [...new Set(entityIds)]),
        or(eq(entities.entityType, "task"), eq(entities.entityType, "project")),
      ),
    );
  return projectHints(organizationId, rows, "tasks");
}

export function referenceChangeHints(
  organizationId: string,
  records: ContextRecord[],
  message?: { id: string; conversationId: string },
): RealtimeHint[] {
  return [
    ...(message
      ? [
          {
            audience: realtimeKeys.conversation(message.conversationId),
            domain: "context" as const,
            messageId: message.id,
          },
        ]
      : []),
    ...records.map((record) => recordHint(organizationId, record, ["related", "activity"])),
  ];
}

function verifiedUsersByEmail(db: DatabaseExecutor, email: string) {
  return db
    .select({ id: user.id })
    .from(user)
    .where(and(eq(user.email, email), eq(user.emailVerified, true)));
}

export async function invitationRefreshHints(
  db: DatabaseExecutor,
  organizationId: string,
  email: string,
): Promise<RealtimeHint[]> {
  // Only admins see a workspace's invitations; the invited person sees their own.
  const [users, admins] = await Promise.all([
    verifiedUsersByEmail(db, email),
    humanAdminActors(db, [organizationId]),
  ]);
  return [
    ...admins.map(({ actorId }) => ({
      audience: realtimeKeys.actor(organizationId, actorId),
      domain: "organization" as const,
      scope: "invitations" as const,
    })),
    ...users.map(({ id }) => ({
      audience: realtimeKeys.user(id),
      domain: "organization" as const,
      scope: "invitations" as const,
    })),
  ];
}

/**
 * A conversation whose `private` flag is given and true, with no record subject, is read only by
 * its participants; others may be read by their whole workspace.
 */
type RemovedConversation = {
  id: string;
  organizationId: string;
  private?: boolean;
  subjectEntityId?: string | null;
};

export async function withRemovalHints<T>(
  tx: DatabaseExecutor,
  conversations: RemovedConversation[],
  mutate: () => Promise<T>,
  options: {
    domain?: Exclude<RealtimeHint["domain"], "messaging" | "records" | "attention">;
    /**
     * The participants who leave, when the conversations stay: only they get the people hints.
     * The readers who stay see the member change in their conversation lists.
     */
    leaving?: SQL;
    /** The conversations are deleted: their readers drop only what they show of them. */
    deleted?: true;
  } = {},
): Promise<T> {
  const { domain, leaving, deleted } = options;
  const hints = await conversationRemovalHints(tx, conversations, leaving, deleted);
  const result = await mutate();
  const effects = effectsFor(tx);
  // A removal changes the access of the people who leave, never of a whole workspace or of the
  // people who only received notifications or requests there: they refresh their own lists.
  for (const hint of hints)
    effects.hint(
      domain && hint.domain === "messaging" && hint.audience[0] === "user"
        ? { audience: hint.audience, domain }
        : hint,
    );
  if (leaving)
    for (const { id } of conversations)
      effects.hint({
        audience: realtimeKeys.conversation(id),
        domain: "messaging",
        scope: "members",
      });
  return result;
}

/**
 * The hints of conversations that their participants leave: each conversation when `leaving` is
 * not given, or only the participants it matches while the conversations stay.
 */
export async function conversationRemovalHints(
  db: DatabaseExecutor,
  conversations: RemovedConversation[],
  leaving?: SQL,
  deleted?: true,
): Promise<RealtimeHint[]> {
  if (!conversations.length) return [];
  const ids = conversations.map((conversation) => conversation.id);
  const participants = await db
    .selectDistinct({
      userId: sql<string>`${actors.userId}`,
      conversationId: messagingParticipants.conversationId,
    })
    .from(messagingParticipants)
    .innerJoin(actors, eq(actors.entityId, messagingParticipants.actorEntityId))
    .where(
      and(
        inArray(messagingParticipants.conversationId, ids),
        isNull(messagingParticipants.leftAt),
        isNotNull(actors.userId),
        leaving,
      ),
    );
  // Notifications of people who stay do not change; the people who leave recheck everything.
  const recipients = leaving
    ? []
    : await db
        .selectDistinct({
          organizationId: notifications.organizationId,
          actorId: notifications.recipientActorEntityId,
        })
        .from(notifications)
        .innerJoin(messagingMessages, eq(messagingMessages.id, notifications.messageId))
        .where(inArray(messagingMessages.conversationId, ids));
  // An agent can leave without its owner: the owner's requests there change either way.
  const requestOwners = await db
    .selectDistinct({
      userId: agentRequests.ownerUserId,
      organizationId: agentRequests.organizationId,
    })
    .from(agentRequests)
    .where(inArray(agentRequests.conversationId, ids));
  // Only a workspace-read conversation changes its workspace's lists. The participants of a
  // private one refresh their own lists and the record context its messages reached.
  const workspaceRead = conversations.filter((row) => !(row.private && !row.subjectEntityId));
  const organizations = leaving ? [] : [...new Set(workspaceRead.map((row) => row.organizationId))];
  const participantContext = !leaving && workspaceRead.length < conversations.length;
  // A deleted conversation names itself, so readers drop only its views. Other removals, where the
  // conversation stays for someone, recheck everything.
  const removed = (audience: Readonly<RealtimeAudience>, conversationId: string): RealtimeHint =>
    deleted && !leaving
      ? { audience, domain: "messaging", scope: "removed", conversationId }
      : { audience, domain: "messaging" };
  const users = [...new Set(participants.map(({ userId }) => userId))];
  const hints: RealtimeHint[] = [
    ...participants.map(({ userId, conversationId }) =>
      removed(realtimeKeys.user(userId), conversationId),
    ),
    ...(participantContext
      ? users.map((userId) => ({ audience: realtimeKeys.user(userId), domain: "context" as const }))
      : []),
    ...(leaving
      ? []
      : workspaceRead.map((row) => removed(realtimeKeys.organization(row.organizationId), row.id))),
    ...organizations.map((id) => ({
      audience: realtimeKeys.organization(id),
      domain: "context" as const,
    })),
    ...recipients.map(({ organizationId, actorId }) => ({
      audience: realtimeKeys.actor(organizationId, actorId),
      domain: "notifications" as const,
    })),
    ...requestOwners.map(({ userId, organizationId }) => ({
      audience: realtimeKeys.user(userId),
      domain: "agent-work" as const,
      workOrganizationId: organizationId,
    })),
  ];
  // A removal that keeps its conversations sends each person and workspace one hint.
  return [...new Map(hints.map((hint) => [JSON.stringify(hint), hint])).values()];
}

/**
 * A change of who takes part in a conversation, without any message change. Every reader sees
 * it in the conversation's row, its member list and its context pages (`members` scope); each
 * person who joined also sees it in their own unread row (`read` scope, to their actor). When a
 * person of another organization is involved, readers refresh everything about the conversation,
 * because history rows show the pictures of live participants from other workspaces.
 */
export function membershipHints(
  conversation: { id: string; organizationId: string },
  { joined = [], left = [] }: { joined?: MemberActor[]; left?: MemberActor[] } = {},
): RealtimeHint[] {
  const external = [...joined, ...left].some(
    (actor) => actor.type === "human" && actor.organizationId !== conversation.organizationId,
  );
  return [
    external
      ? { audience: realtimeKeys.conversation(conversation.id), domain: "messaging" }
      : {
          audience: realtimeKeys.conversation(conversation.id),
          domain: "messaging",
          scope: "members",
        },
    ...joined.flatMap((actor): RealtimeHint[] =>
      actor.type === "human"
        ? [
            {
              audience: realtimeKeys.actor(actor.organizationId, actor.entityId),
              domain: "messaging",
              scope: "read",
              conversationId: conversation.id,
            },
          ]
        : [],
    ),
  ];
}

/** Names who toggled which emoji: the readers see both, and the toggling client skips its echo. */
export function reactionChangeHints(change: {
  conversationId: string;
  organizationId: string;
  messageId: string;
  threadId: string | null;
  actorId: string;
  emoji: string;
}): RealtimeHint[] {
  return [
    {
      audience: realtimeKeys.conversation(change.conversationId),
      domain: "messaging",
      scope: "reactions",
      messageId: change.messageId,
      threadId: change.threadId,
      actorId: change.actorId,
      emoji: change.emoji,
    },
  ];
}

export function messageChangeHints(
  change: {
    conversationId: string;
    organizationId: string;
    messageId?: string;
    threadId?: string | null;
  },
  effects: { work?: ContextRecord[] } = {},
): RealtimeHint[] {
  const conversation: RealtimeHint = {
    audience: realtimeKeys.conversation(change.conversationId),
    domain: "messaging",
    scope: "messages",
  };
  if (change.messageId) conversation.messageId = change.messageId;
  if (change.threadId !== undefined) conversation.threadId = change.threadId;
  return [conversation, ...referenceChangeHints(change.organizationId, effects.work ?? [])];
}
