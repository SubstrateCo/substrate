import { activityLabel } from "@substrate/contracts/activity";
import {
  parseSessionKey,
  wakeReason,
  type AgentQueueWaitReason,
  type AgentStatusView,
} from "@substrate/contracts/agent-work";

import { actors } from "../../../core/actors/schema";
import { entities } from "../../../core/entities/schema";
import type { DatabaseExecutor } from "../../../core/executor";
import { entityReaders } from "../../../core/permissions/visibility";
import type { ActorScope } from "../../../core/repository-context";
import type { SessionIdentity } from "../../../core/session/identity";
import { entityActivity } from "../../activity/schema";
import { messagingMessages } from "../../messaging/schema";
import { backgroundSlot, requestedInput } from "../host/claims/claim";
import type { TurnRow } from "../host/held-turn";
import { ownerBatchWindowMs } from "../queue/batching";
import type { ItemRow } from "../queue/items";
import type { SessionRow } from "../queue/sessions";
import { agentRoutines } from "../routines/routines.schema";
import { visibleAmong } from "../status/status";
import { agentSubscriptions } from "../subscriptions/subscriptions.schema";
import type { turnSourceMessages } from "../turns/turn-sources";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";

type SourceItem = Pick<ItemRow, "sourceRef" | "sessionId">;

/** A private result DM does not confer access to the watched scope or matched evidence. */
export async function sourceFacts(
  db: DatabaseExecutor,
  identity: SessionIdentity & Pick<ActorScope, "disabledApps">,
  sessions: SessionRow[],
  items: SourceItem[],
  known?: ReadonlySet<string>,
) {
  const watchIds = new Set<string>();
  const recordIds = new Set<string>();
  const messageIds = new Set<string>();
  const activityIds = new Set<string>();
  for (const session of sessions) {
    const key = parseSessionKey(session.key);
    if (key?.kind === "task") recordIds.add(key.id);
    if (key?.kind === "subscription") watchIds.add(key.id);
  }
  for (const { sourceRef: ref } of items) {
    if (ref.source === "record_event") recordIds.add(ref.entityId);
    if (ref.source !== "subscription_event") continue;
    watchIds.add(ref.subscriptionId);
    for (const id of ref.messageIds) messageIds.add(id);
    for (const id of ref.activityIds) activityIds.add(id);
  }
  const watches = watchIds.size
    ? await db
        .select({
          id: agentSubscriptions.id,
          agentId: agentSubscriptions.userAgentId,
          record: agentSubscriptions.scopeEntityId,
          conversation: agentSubscriptions.scopeConversationId,
          mode: agentSubscriptions.mode,
          scope: agentSubscriptions.scope,
          automatic: agentSubscriptions.automaticSlot,
          status: agentSubscriptions.status,
        })
        .from(agentSubscriptions)
        .where(
          and(
            eq(agentSubscriptions.organizationId, identity.organizationId),
            eq(agentSubscriptions.ownerUserId, identity.userId),
            inArray(agentSubscriptions.id, [...watchIds]),
          ),
        )
    : [];
  for (const watch of watches) if (watch.record) recordIds.add(watch.record);
  const events = activityIds.size
    ? await db
        .select({
          id: entityActivity.id,
          record: entityActivity.entityId,
          type: entityActivity.entityType,
          action: entityActivity.action,
          fields: entityActivity.changedFields,
        })
        .from(entityActivity)
        .where(
          and(
            eq(entityActivity.organizationId, identity.organizationId),
            inArray(entityActivity.id, [...activityIds]),
          ),
        )
    : [];
  for (const event of events) recordIds.add(event.record);
  const [records, messages] = await Promise.all([
    recordIds.size
      ? db
          .select({ id: entities.entityId, title: entities.title })
          .from(entities)
          .innerJoin(
            actors,
            and(
              eq(actors.organizationId, identity.organizationId),
              eq(actors.userId, identity.userId),
            ),
          )
          .where(
            and(
              eq(entities.organizationId, identity.organizationId),
              inArray(entities.entityId, [...recordIds]),
              isNull(entities.deletedAt),
              sql`${actors.entityId} in (${entityReaders(identity.organizationId, entities.entityId, identity.disabledApps)})`,
            ),
          )
      : Promise.resolve([]),
    messageIds.size
      ? db
          .select({ id: messagingMessages.id, conversation: messagingMessages.conversationId })
          .from(messagingMessages)
          .where(
            and(
              inArray(messagingMessages.id, [...messageIds]),
              isNull(messagingMessages.deletedAt),
            ),
          )
          .orderBy(messagingMessages.createdAt, messagingMessages.id)
      : Promise.resolve([]),
  ]);
  const titles = new Map(records.map((row) => [row.id, row.title]));
  const conversations = await visibleAmong(
    db,
    identity,
    [
      ...sessions.flatMap((session) => [
        session.originConversationId,
        session.destinationConversationId,
      ]),
      ...watches.map((watch) => watch.conversation),
      ...messages.map((message) => message.conversation),
    ],
    known,
  );
  const readableMessages = new Map(
    messages
      .filter((row) => conversations.has(row.conversation))
      .map((row, order) => [
        row.id,
        { messageId: row.id, conversationId: row.conversation, order },
      ]),
  );
  const readableEvents = new Map(
    events.filter((row) => titles.has(row.record)).map((row) => [row.id, row]),
  );
  const readableWatches = new Map(
    watches
      .filter(
        (row) =>
          (!row.record || titles.has(row.record)) &&
          (!row.conversation || conversations.has(row.conversation)),
      )
      .map((row) => [row.id, row]),
  );
  const visible = (session: SessionRow) => {
    if (session.originConversationId && !conversations.has(session.originConversationId))
      return false;
    if (session.destinationConversationId && !conversations.has(session.destinationConversationId))
      return false;
    const key = parseSessionKey(session.key);
    if (session.kind === "task") return !!key && titles.has(key.id);
    if (session.kind === "subscription")
      return !!key && readableWatches.get(key.id)?.agentId === session.userAgentId;
    return true;
  };
  function canRead({ sourceRef: ref }: SourceItem) {
    if (ref.source === "record_event") return titles.has(ref.entityId);
    if (
      ref.source === "owner_message" ||
      ref.source === "agent_message" ||
      ref.source === "thread_context"
    )
      return conversations.has(ref.conversationId);
    return (
      ref.source !== "subscription_event" ||
      (readableWatches.has(ref.subscriptionId) &&
        ref.activityIds.every((id) => readableEvents.has(id)) &&
        ref.messageIds.every((id) => readableMessages.has(id)))
    );
  }
  function reasons(rows: SourceItem[]) {
    const reasons = new Set<string>();
    for (const { sourceRef: ref } of rows) {
      if (ref.source === "thread_context") continue;
      if (ref.source === "subscription_event") {
        const watch = readableWatches.get(ref.subscriptionId);
        let label = "Observation watch";
        if (watch?.scope === "responsible") label = "Assigned work";
        else if (watch?.mode === "standing") label = "Standing instruction";
        else if (watch?.automatic != null) label = "Thread follow";
        if (ref.messageIds.length) reasons.add(`${label}: new message`);
        for (const id of ref.activityIds) {
          const event = readableEvents.get(id);
          if (event)
            reasons.add(`${label}: ${activityLabel(event.type, event.action, event.fields)}`);
        }
      } else if (ref.source === "subscription_review") {
        reasons.add(
          ref.reason === "setup"
            ? "You requested a subscription review"
            : "Weekly subscription review",
        );
      } else reasons.add(wakeReason(ref));
    }
    return [...reasons];
  }
  function matchedMessages(rows: SourceItem[]) {
    return rows
      .flatMap(({ sourceRef: ref }) =>
        ref.source === "subscription_event"
          ? ref.messageIds.flatMap((id) => readableMessages.get(id) ?? [])
          : [],
      )
      .sort((a, b) => a.order - b.order)
      .map(({ messageId, conversationId }) => ({ messageId, conversationId }));
  }
  return Object.assign(visible, {
    conversations,
    canRead,
    reasons,
    titles,
    matchedMessages,
    readableWatches,
  });
}

export function queueBlocker({
  enabled,
  device,
  session,
  items,
  live,
  attention,
  agentSlots,
  agentLimit,
  now,
}: {
  enabled: boolean;
  device: AgentStatusView["device"];
  session: SessionRow;
  items: (ItemRow & { attentionHold?: AgentQueueWaitReason | null })[];
  live: TurnRow | undefined;
  attention: TurnRow | undefined;
  agentSlots: number[];
  agentLimit: number | null;
  now: Date;
}): { waitReason: AgentQueueWaitReason; blockingTurnId: string | null } {
  const blocked = (waitReason: AgentQueueWaitReason, turn?: TurnRow) => ({
    waitReason,
    blockingTurnId: turn?.id ?? null,
  });
  if (items.some((item) => item.status === "uncertain")) return blocked("uncertain", attention);
  if (!enabled) return blocked("agent_off");
  if (session.status === "closed") return blocked("session_closed");
  if (!device) return blocked("no_desktop");
  if (items.length && items.every((item) => item.attentionHold)) {
    const reason = items[0]!.attentionHold!;
    return blocked(reason === "source_held" && session.kind === "task" ? "task_held" : reason);
  }
  if (!device.online) return blocked("desktop_offline");
  if (items.every((item) => item.availableAt.getTime() > now.getTime() + ownerBatchWindowMs))
    return blocked("scheduled");
  if (attention) return blocked("needs_attention", attention);
  if (live) return blocked("earlier_work", live);
  const [slot] = agentSlots;
  if (slot === undefined || (!items.some(requestedInput) && !backgroundSlot(slot, agentLimit)))
    return blocked("capacity");
  return blocked("pickup");
}

export async function activitySubjects(
  db: DatabaseExecutor,
  identity: SessionIdentity,
  items: ItemRow[],
  turns: TurnRow[],
  sessions: Map<string, SessionRow>,
  visible: Awaited<ReturnType<typeof sourceFacts>>,
  sources: Awaited<ReturnType<typeof turnSourceMessages>>,
) {
  const hiddenTurns = new Set<string | null>(
    items.flatMap((item) => (item.turnId && !visible.canRead(item) ? [item.turnId] : [])),
  );
  const shown = items.filter((item) => {
    const session = sessions.get(item.sessionId);
    return session && visible(session) && visible.canRead(item) && !hiddenTurns.has(item.turnId);
  });
  const messageIds = [
    ...visible.matchedMessages(shown).map((row) => row.messageId),
    ...shown.flatMap((item) =>
      item.sourceRef.source === "owner_message" || item.sourceRef.source === "agent_message"
        ? [item.sourceRef.messageId]
        : [],
    ),
    ...turns.flatMap((turn) => {
      const session = sessions.get(turn.sessionId);
      return session && visible(session) && !hiddenTurns.has(turn.id)
        ? (sources.get(turn.id) ?? []).map((source) => source.messageId)
        : [];
    }),
  ];
  const routineIds = shown.flatMap((item) =>
    item.sourceRef.source === "routine" ? [item.sourceRef.routineId] : [],
  );
  const uniqueMessageIds = [...new Set(messageIds)];
  const uniqueRoutineIds = [...new Set(routineIds)];
  const [messages, routines] = await Promise.all([
    uniqueMessageIds.length
      ? db
          .select({
            id: messagingMessages.id,
            conversationId: messagingMessages.conversationId,
            text: sql<string>`left(${messagingMessages.body}, 240)`,
          })
          .from(messagingMessages)
          .where(
            and(
              inArray(messagingMessages.id, uniqueMessageIds),
              isNull(messagingMessages.deletedAt),
            ),
          )
      : Promise.resolve([]),
    uniqueRoutineIds.length
      ? db
          .select()
          .from(agentRoutines)
          .where(
            and(
              inArray(agentRoutines.id, uniqueRoutineIds),
              eq(agentRoutines.ownerUserId, identity.userId),
              eq(agentRoutines.organizationId, identity.organizationId),
            ),
          )
      : Promise.resolve([]),
  ]);
  const readable = await visibleAmong(
    db,
    identity,
    [
      ...messages.map((message) => message.conversationId),
      ...routines.map((routine) => routine.destinationConversationId),
    ],
    visible.conversations,
  );
  const readableMessagesById = new Map<string, (typeof messages)[number]>();
  const readableRoutinesById = new Map<string, (typeof routines)[number]>();
  for (const message of messages)
    if (readable.has(message.conversationId)) readableMessagesById.set(message.id, message);
  for (const routine of routines)
    if (readable.has(routine.destinationConversationId))
      readableRoutinesById.set(routine.id, routine);
  const subjects: Record<string, string> = {};
  for (const session of sessions.values()) {
    if (!visible(session)) continue;
    const key = parseSessionKey(session.key);
    const id = key?.kind === "task" ? key.id : key && visible.readableWatches.get(key.id)?.record;
    const title = id && visible.titles.get(id);
    if (title) subjects[session.id] = title;
  }
  for (const message of readableMessagesById.values())
    if (message.text.trim()) subjects[message.id] = message.text.trim();
  for (const item of shown) {
    const ref = item.sourceRef;
    const session = sessions.get(item.sessionId)!;
    if (session.kind === "memory") {
      subjects[item.sessionId] = "Reviewed its memory";
      if (item.turnId) subjects[item.turnId] = "Reviewed its memory";
      continue;
    }
    const candidateMessage =
      ref.source === "owner_message" || ref.source === "agent_message"
        ? readableMessagesById.get(ref.messageId)
        : undefined;
    const message =
      candidateMessage &&
      (ref.source === "owner_message" || ref.source === "agent_message") &&
      candidateMessage.conversationId === ref.conversationId
        ? candidateMessage
        : undefined;
    const wakeNote = ref.source === "self_wake" ? item.body : null;
    const text =
      message?.text ??
      (ref.source === "routine" ? readableRoutinesById.get(ref.routineId)?.name : undefined) ??
      wakeNote;
    if (!text?.trim()) continue;
    subjects[item.sessionId] ??= text.trim();
    if (item.turnId) subjects[item.turnId] ??= text.trim();
  }
  for (const turn of turns) {
    const session = sessions.get(turn.sessionId);
    if (subjects[turn.id] || hiddenTurns.has(turn.id)) continue;
    if (!session || !visible(session)) continue;
    if (subjects[session.id] && (session.kind === "task" || session.kind === "subscription")) {
      subjects[turn.id] = subjects[session.id]!;
      continue;
    }
    if (session.kind === "memory") {
      subjects[turn.id] = "Reviewed its memory";
      continue;
    }
    const source = sources.get(turn.id)?.at(-1);
    const candidateMessage = source ? readableMessagesById.get(source.messageId) : undefined;
    const text =
      candidateMessage && source && candidateMessage.conversationId === source.conversationId
        ? candidateMessage.text
        : undefined;
    if (text?.trim()) subjects[turn.id] = text.trim();
  }
  return subjects;
}
