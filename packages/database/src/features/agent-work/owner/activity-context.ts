import type { AgentQueueWaitReason, AgentStatusView } from "@substrate/contracts/agent-work";

import type { DatabaseExecutor } from "../../../core/executor";
import type { SessionIdentity } from "../../../core/session/identity";
import { messagingMessages } from "../../messaging/schema";
import { deviceTurnCap } from "../host/claims/claim";
import type { TurnRow } from "../host/held-turn";
import { ownerBatchWindowMs, type ItemRow } from "../queue/items";
import type { SessionRow } from "../queue/sessions";
import { agentRoutines } from "../routines/routines.schema";
import { visibleAmong } from "../status/status";
import type { turnSourceMessages } from "../turns/turn-sources";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";

export function queueBlocker({
  enabled,
  device,
  session,
  items,
  live,
  attention,
  occupied,
  agentAtCapacity,
  now,
}: {
  enabled: boolean;
  device: AgentStatusView["device"];
  session: SessionRow;
  items: (ItemRow & { attentionHold?: AgentQueueWaitReason | null })[];
  live: TurnRow | undefined;
  attention: TurnRow | undefined;
  occupied: number;
  agentAtCapacity: boolean;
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
  if (agentAtCapacity || occupied >= deviceTurnCap) return blocked("capacity");
  return blocked("pickup");
}

export async function activitySubjects(
  db: DatabaseExecutor,
  identity: SessionIdentity,
  items: ItemRow[],
  turns: TurnRow[],
  sessions: Map<string, SessionRow>,
  visible: ((session: SessionRow) => boolean) & { conversations: ReadonlySet<string> },
  sources: Awaited<ReturnType<typeof turnSourceMessages>>,
) {
  const shown = items.filter((item) => {
    const session = sessions.get(item.sessionId);
    return session && visible(session);
  });
  const messageIds = [
    ...shown.flatMap((item) =>
      item.sourceRef.source === "owner_message" ? [item.sourceRef.messageId] : [],
    ),
    ...turns.flatMap((turn) => {
      const session = sessions.get(turn.sessionId);
      return session && visible(session)
        ? (sources.get(turn.id) ?? []).map((source) => source.messageId)
        : [];
    }),
  ];
  const routineIds = shown.flatMap((item) =>
    item.sourceRef.source === "routine" ? [item.sourceRef.routineId] : [],
  );
  const messages = messageIds.length
    ? await db
        .select({
          id: messagingMessages.id,
          conversationId: messagingMessages.conversationId,
          text: sql<string>`left(${messagingMessages.body}, 240)`,
        })
        .from(messagingMessages)
        .where(and(inArray(messagingMessages.id, messageIds), isNull(messagingMessages.deletedAt)))
    : [];
  const routines = routineIds.length
    ? await db
        .select()
        .from(agentRoutines)
        .where(
          and(
            inArray(agentRoutines.id, routineIds),
            eq(agentRoutines.ownerUserId, identity.userId),
            eq(agentRoutines.organizationId, identity.organizationId),
          ),
        )
    : [];
  const readable = await visibleAmong(
    db,
    identity,
    [
      ...messages.map((message) => message.conversationId),
      ...routines.map((routine) => routine.destinationConversationId),
    ],
    visible.conversations,
  );
  const subjects: Record<string, string> = {};
  for (const message of messages)
    if (readable.has(message.conversationId) && message.text.trim())
      subjects[message.id] = message.text.trim();
  for (const item of shown) {
    const ref = item.sourceRef;
    const session = sessions.get(item.sessionId)!;
    if (session.kind === "memory") {
      subjects[item.sessionId] = "Reviewed its memory";
      if (item.turnId) subjects[item.turnId] = "Reviewed its memory";
      continue;
    }
    const message =
      ref.source === "owner_message"
        ? messages.find(
            (entry) =>
              entry.id === ref.messageId &&
              entry.conversationId === ref.conversationId &&
              readable.has(entry.conversationId),
          )
        : undefined;
    const wakeNote = ref.source === "self_wake" ? item.body : null;
    const text =
      message?.text ??
      (ref.source === "routine"
        ? routines.find(
            (entry) => entry.id === ref.routineId && readable.has(entry.destinationConversationId),
          )?.name
        : undefined) ??
      wakeNote;
    if (!text?.trim()) continue;
    subjects[item.sessionId] ??= text.trim();
    if (item.turnId) subjects[item.turnId] ??= text.trim();
  }
  for (const turn of turns) {
    const session = sessions.get(turn.sessionId);
    if (!session || !visible(session) || subjects[turn.id]) continue;
    if (session.kind === "memory") {
      subjects[turn.id] = "Reviewed its memory";
      continue;
    }
    const source = sources.get(turn.id)?.at(-1);
    const message =
      source &&
      messages.find(
        (entry) =>
          entry.id === source.messageId &&
          entry.conversationId === source.conversationId &&
          readable.has(entry.conversationId),
      );
    const text = message?.text;
    if (text?.trim()) subjects[turn.id] = text.trim();
  }
  return subjects;
}
