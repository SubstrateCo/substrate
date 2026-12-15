import type { TurnPlace } from "@substrate/contracts/agent-tools";
import {
  sessionKeys,
  type AgentRoutineView,
  type RoutineChanges,
  type RoutineApprovalState,
  type AgentWorkCaller,
} from "@substrate/contracts/agent-work";
import { realtimeKeys } from "@substrate/contracts/realtime";
import type { WorkspaceIdentity } from "@substrate/contracts/workspace";

import { userAgentActor } from "../../../core/actors/provisioning/provisioning";
import { effectsFor } from "../../../core/effects";
import type { DatabaseExecutor } from "../../../core/executor";
import { AccessDeniedError, ConflictError, ValidationError } from "../../../errors";
import { createMessagingService } from "../../messaging/service";
import { invalidateUnstarted } from "../host/lifecycle/invalidation";
import { requirePlace } from "../place";
import { itemsInSession } from "../queue/items";
import type { AgentOwner } from "../queue/sessions";
import { agentSessions } from "../queue/sessions.schema";
import { limitedNextFire } from "./limits";
import { agentRoutines } from "./routines.schema";
import { nextOccurrence, validCron } from "./schedule";
import { and, desc, eq, sql } from "drizzle-orm";

export type RoutineRow = typeof agentRoutines.$inferSelect;

const revisedFields = [
  "name",
  "prompt",
  "cron",
  "timezone",
  "maxRuns",
  "destinationConversationId",
  "destinationThreadId",
] as const;

const iso = (value: Date | null) => value?.toISOString() ?? null;

export function routineView(row: RoutineRow): AgentRoutineView {
  return {
    id: row.id,
    userAgentId: row.userAgentId,
    name: row.name,
    prompt: row.prompt,
    cron: row.cron,
    timezone: row.timezone,
    revision: row.revision,
    approvedRevision: row.approvedRevision,
    destination: {
      conversationId: row.destinationConversationId,
      threadId: row.destinationThreadId,
    },
    catchUp: "latest",
    enabled: row.enabled,
    expiresAt: iso(row.expiresAt),
    maxRuns: row.maxRuns,
    runsStarted: row.runsStarted,
    nextFireAt: iso(row.nextFireAt),
    lastFiredAt: iso(row.lastFiredAt),
    createdAt: row.createdAt.toISOString(),
  };
}

export const routineApproved = (row: RoutineApprovalState) => row.approvedRevision === row.revision;

function checkSchedule(cron: string, timezone: string) {
  if (!validCron(cron, timezone)) throw new ValidationError("Invalid cron expression.");
}

async function destinationOf(
  db: DatabaseExecutor,
  owner: WorkspaceIdentity,
  userAgentId: string,
  place: TurnPlace | null,
): Promise<TurnPlace> {
  if (place) {
    await requirePlace(db, owner, place);
    return place;
  }
  const direct = await createMessagingService(db, owner).createConversation({
    kind: "agent_dm",
    agentIds: [userAgentId],
  });
  return { conversationId: direct.id, threadId: null };
}

function changed(db: DatabaseExecutor, row: AgentOwner) {
  effectsFor(db).hint({
    audience: realtimeKeys.user(row.ownerUserId),
    domain: "agent-work",
    workOrganizationId: row.organizationId,
  });
  effectsFor(db).routinesChanged();
}

export async function requireRoutine(
  db: DatabaseExecutor,
  owner: WorkspaceIdentity,
  routineId: string,
  userAgentId?: string,
) {
  const [row] = await db
    .select()
    .from(agentRoutines)
    .where(
      and(
        eq(agentRoutines.id, routineId),
        eq(agentRoutines.organizationId, owner.organizationId),
        eq(agentRoutines.ownerUserId, owner.userId),
        userAgentId ? eq(agentRoutines.userAgentId, userAgentId) : undefined,
      ),
    );
  if (!row) throw new AccessDeniedError();
  return row;
}

export async function listRoutines(
  db: DatabaseExecutor,
  owner: WorkspaceIdentity,
  userAgentId: string,
) {
  return db
    .select()
    .from(agentRoutines)
    .where(
      and(
        eq(agentRoutines.organizationId, owner.organizationId),
        eq(agentRoutines.ownerUserId, owner.userId),
        eq(agentRoutines.userAgentId, userAgentId),
      ),
    )
    .orderBy(desc(agentRoutines.createdAt), desc(agentRoutines.id));
}

export interface NewRoutine {
  name: string;
  prompt: string;
  cron: string;
  timezone: string;
  enabled: boolean;
  destination: TurnPlace | null;
  expiresAt?: string | null;
  maxRuns?: number | null;
}

function checkLimits(input: { expiresAt?: string | null; maxRuns?: number | null }, now: Date) {
  if (input.expiresAt != null) {
    const cutoff = new Date(input.expiresAt);
    if (!Number.isFinite(cutoff.getTime()) || cutoff <= now)
      throw new ValidationError("Choose an expiration time in the future.");
  }
  if (
    input.maxRuns != null &&
    (!Number.isInteger(input.maxRuns) || input.maxRuns <= 0 || input.maxRuns > 2_147_483_647)
  )
    throw new ValidationError("Enter a run limit from 1 to 2,147,483,647.");
}

export async function createRoutine(
  db: DatabaseExecutor,
  owner: WorkspaceIdentity,
  userAgentId: string,
  input: NewRoutine,
  author: AgentWorkCaller,
  now = new Date(),
) {
  checkSchedule(input.cron, input.timezone);
  checkLimits(input, now);
  const limits = {
    expiresAt: input.expiresAt ? new Date(input.expiresAt) : null,
    maxRuns: input.maxRuns ?? null,
    runsStarted: 0,
  };
  const actor = await userAgentActor(db, { ...owner, userAgentId });
  const destination = await destinationOf(db, owner, userAgentId, input.destination);
  const [row] = await db
    .insert(agentRoutines)
    .values({
      organizationId: owner.organizationId,
      userAgentId,
      agentActorEntityId: actor.entityId,
      ownerUserId: owner.userId,
      name: input.name,
      prompt: input.prompt,
      cron: input.cron,
      timezone: input.timezone,
      enabled: input.enabled,
      pauseReason: input.enabled ? null : author,
      pausedAt: input.enabled ? null : now,
      ...limits,
      approvedRevision: 1,
      destinationConversationId: destination.conversationId,
      destinationThreadId: destination.threadId,
      nextFireAt: limitedNextFire(nextOccurrence(input.cron, input.timezone, now), limits, now),
      createdAt: now,
      updatedAt: now,
    })
    .returning();
  changed(db, row!);
  return row!;
}

export async function updateRoutine(
  db: DatabaseExecutor,
  routine: RoutineRow,
  changes: RoutineChanges,
  author: AgentWorkCaller,
  now = new Date(),
  ownerAuthorized = false,
) {
  const { destination: place, expiresAt, ...rest } = changes;
  const ownerPause = !routine.enabled && routine.pauseReason !== "agent";
  const agentResuming = author === "agent" && changes.enabled;
  if (agentResuming && ownerPause && !ownerAuthorized)
    throw new ValidationError("Resuming an owner-paused routine requires a new owner request.");
  checkLimits(
    {
      ...rest,
      expiresAt: expiresAt === iso(routine.expiresAt) ? undefined : expiresAt,
    },
    now,
  );
  const values: Partial<typeof agentRoutines.$inferInsert> = { ...rest };
  if (
    changes.enabled !== undefined &&
    (changes.enabled !== routine.enabled || (!changes.enabled && author === "owner"))
  ) {
    values.pauseReason = changes.enabled ? null : author;
    values.pausedAt = changes.enabled ? null : now;
  }
  if (expiresAt !== undefined) values.expiresAt = expiresAt === null ? null : new Date(expiresAt);
  if (place !== undefined) {
    const owner = { organizationId: routine.organizationId, userId: routine.ownerUserId };
    const target = await destinationOf(db, owner, routine.userAgentId, place);
    values.destinationConversationId = target.conversationId;
    values.destinationThreadId = target.threadId;
  }
  const cron = values.cron ?? routine.cron;
  const timezone = values.timezone ?? routine.timezone;
  checkSchedule(cron, timezone);
  const revised =
    (expiresAt !== undefined && iso(values.expiresAt ?? null) !== iso(routine.expiresAt)) ||
    revisedFields.some((field) => values[field] !== undefined && values[field] !== routine[field]);
  const revision = revised ? routine.revision + 1 : routine.revision;
  const limits = { ...routine, ...values };
  const next = limitedNextFire(nextOccurrence(cron, timezone, now), limits, now);
  const [row] = await db
    .update(agentRoutines)
    .set({
      ...values,
      revision,
      approvedRevision: revised ? revision : routine.approvedRevision,
      // A start can consume the last run without changing the instruction revision.
      nextFireAt:
        next && limits.maxRuns !== null
          ? sql`case when ${agentRoutines.runsStarted} < ${limits.maxRuns} then ${next.toISOString()}::timestamptz end`
          : next,
      updatedAt: now,
    })
    .where(
      and(
        eq(agentRoutines.id, routine.id),
        eq(agentRoutines.revision, routine.revision),
        eq(agentRoutines.enabled, routine.enabled),
        sql`${agentRoutines.pausedAt} is not distinct from ${routine.pausedAt?.toISOString() ?? null}::timestamptz`,
      ),
    )
    .returning();
  if (!row) throw new ConflictError("The routine changed. Try again.");
  if (revised)
    await invalidateUnstarted(
      db,
      itemsInSession(db, { userAgentId: row.userAgentId, key: sessionKeys.routine(row.id) }),
      "routine_changed",
    );
  await db
    .update(agentSessions)
    .set({
      destinationConversationId: row.destinationConversationId,
      destinationThreadId: row.destinationThreadId,
      updatedAt: now,
    })
    .where(
      and(
        eq(agentSessions.userAgentId, row.userAgentId),
        eq(agentSessions.key, sessionKeys.routine(row.id)),
      ),
    );
  changed(db, row);
  return row;
}

export async function deleteRoutine(db: DatabaseExecutor, routine: RoutineRow) {
  await invalidateUnstarted(
    db,
    itemsInSession(db, { userAgentId: routine.userAgentId, key: sessionKeys.routine(routine.id) }),
    "routine_deleted",
  );
  await db.delete(agentRoutines).where(eq(agentRoutines.id, routine.id));
  changed(db, routine);
}

export async function approveRoutine(
  db: DatabaseExecutor,
  routine: RoutineRow,
  revision: number,
  now = new Date(),
) {
  const [row] = await db
    .update(agentRoutines)
    .set({
      approvedRevision: revision,
      nextFireAt: limitedNextFire(
        nextOccurrence(routine.cron, routine.timezone, now),
        routine,
        now,
      ),
      updatedAt: now,
    })
    .where(and(eq(agentRoutines.id, routine.id), eq(agentRoutines.revision, revision)))
    .returning();
  if (!row) throw new ConflictError("The routine changed. Review it again.");
  changed(db, row);
  return row;
}
