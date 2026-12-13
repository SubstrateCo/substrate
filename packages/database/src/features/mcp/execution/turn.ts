import type { TurnContext, TurnPlace } from "@substrate/contracts/agent-tools";
import { parseSessionKey, type AgentSessionKind } from "@substrate/contracts/agent-work";
import { optionalAppIds, type OptionalAppId } from "@substrate/contracts/apps";
import type { TurnKind } from "@substrate/contracts/harness-runtime";

import { actors } from "../../../core/actors/schema";
import { userAgents } from "../../../core/actors/user-agents.schema";
import { organizationApps } from "../../../core/apps/schema";
import { user } from "../../../core/authentication/schema";
import { desktopDevices } from "../../../core/devices/schema";
import { entities } from "../../../core/entities/schema";
import type { DatabaseExecutor } from "../../../core/executor";
import { member } from "../../../core/organizations/schema";
import type { SessionIdentity } from "../../../core/session/identity";
import { agentWorkspace, resolvedAgentWorkspace } from "../../../core/session/workspace";
import { AccessDeniedError, ConflictError, ValidationError } from "../../../errors";
import {
  activeLineage,
  automaticAncestors,
  liveParent,
  upstreamHeld,
} from "../../agent-work/admission/activity";
import { collaborationLive, liveDelegation } from "../../agent-work/admission/collaboration";
import { currentTaskScope } from "../../agent-work/admission/task-scope";
import { sourceFacts } from "../../agent-work/owner/activity-context";
import { requirePlace } from "../../agent-work/place";
import { agentSessions } from "../../agent-work/queue/sessions.schema";
import { agentWorkItems } from "../../agent-work/queue/work-items.schema";
import { agentRoutines } from "../../agent-work/routines/routines.schema";
import { agentSubscriptions } from "../../agent-work/subscriptions/subscriptions.schema";
import { agentTurns } from "../../agent-work/turns/turns.schema";
import { runWorkflow, step, failWork } from "../../agent-work/workflow";
import {
  messagingConversations,
  messagingMessages,
  messagingParticipants,
} from "../../messaging/schema";
import { and, eq, inArray, sql } from "drizzle-orm";
import { Effect } from "effect";

export interface ServerTurn {
  collaborationRootTurnId?: string;
  goalTurnId?: string | null;
  review?: "weekly" | "setup" | null;
  addressed?: boolean;
  resourceId?: string | null;
  watch?: TurnPlace | null;
  sourceThreads?: string[];
  sourceRevision?: number | null;
  needsReportApproval?: boolean;
  privateDestination?: boolean;
  proactiveEnabled?: typeof userAgents.$inferSelect.proactiveEnabled;
  turnId: string;
  attempt: number;
  userAgentId: string;
  sessionId: string;
  sessionKey: string;
  sessionKind: AgentSessionKind;
  kind: TurnKind;
  origin: TurnPlace | null;
  destination: TurnPlace | null;
  handoff: boolean;
}

const place = (conversationId: string | null, threadId: string | null) =>
  conversationId ? { conversationId, threadId } : null;

const turnEnded = "This turn has ended. Its calls no longer run.";

interface TurnRow {
  review: ServerTurn["review"];
  addressed: boolean;
  watchRecord: string | null;
  watchConversation: string | null;
  watchThread: string | null;
  unexpired: boolean;
  needsReportApproval: boolean;
  sourceCurrent: boolean;
  privateDestination: boolean;
  proactiveEnabled: typeof userAgents.$inferSelect.proactiveEnabled;
  taskAllowed: boolean;
  turn: typeof agentTurns.$inferSelect | null;
  session: typeof agentSessions.$inferSelect | null;
  homeDeviceId: string | null;
  callerDeviceId: string | null;
  dmThreadAsked: string | null;
}

/**
 * Checks the turn a call names: it must be live, in the called attempt, and leased to the calling
 * device, which is the agent's home.
 */
function liveTurnOf(row: TurnRow | undefined, context: TurnContext): ServerTurn {
  if (!row?.callerDeviceId || !row.turn || !row.session) throw new AccessDeniedError();
  const { turn, session } = row;
  if (
    (turn.status !== "running" && turn.status !== "waiting") ||
    turn.attempt !== context.attempt ||
    !row.unexpired
  )
    throw new ConflictError(turnEnded);
  if (turn.leaseDeviceId !== row.callerDeviceId || row.homeDeviceId !== row.callerDeviceId)
    throw new AccessDeniedError();
  if (!row.taskAllowed || !row.sourceCurrent) throw new AccessDeniedError();
  const origin = place(session.originConversationId, session.originThreadId);
  return {
    ...(turn.collaborationRootTurnId && {
      collaborationRootTurnId: turn.collaborationRootTurnId,
      goalTurnId: turn.goalTurnId,
    }),
    turnId: turn.id,
    addressed: row.addressed,
    review: row.review,
    resourceId:
      session.kind === "task" ? (parseSessionKey(session.key)?.id ?? null) : row.watchRecord,
    watch: place(row.watchConversation, row.watchThread),
    sourceRevision: session.sourceRevision,
    proactiveEnabled: row.proactiveEnabled,
    privateDestination: row.privateDestination,
    needsReportApproval: row.needsReportApproval,
    attempt: turn.attempt,
    userAgentId: turn.userAgentId,
    sessionId: session.id,
    sessionKey: session.key,
    sessionKind: session.kind,
    kind: turn.kind,
    origin:
      session.kind === "dm" && turn.kind === "interactive" && origin
        ? { ...origin, threadId: row.dmThreadAsked ?? origin.threadId }
        : origin,
    destination: place(session.destinationConversationId, session.destinationThreadId),
    handoff: turn.handoff,
  };
}

const activeInput = sql`${agentWorkItems.turnId} = ${agentTurns.id}
  and ${agentWorkItems.sessionId} = ${agentSessions.id}
  and not ${agentWorkItems.held}
  and ${inArray(agentWorkItems.status, ["submitted", "consumed"])}`;

// Match turnPlace, including DM sessions with only an origin. A different agent's
// private conversation is not this agent's owner digest destination.
const privateDestination = sql<boolean>`exists (select 1 from ${messagingConversations} c
  join ${messagingParticipants} p on p.conversation_id=c.id and p.left_at is null
  where c.kind='agent_dm' and c.organization_id=${agentTurns.organizationId}
  and p.actor_entity_id=${agentTurns.agentActorEntityId}
  and c.id=case when ${agentTurns.kind}='unattended' or ${agentSessions.kind} in ('routine','subscription')
    then coalesce(${agentSessions.destinationConversationId},${agentSessions.originConversationId})
    else coalesce(${agentSessions.originConversationId},${agentSessions.destinationConversationId}) end)`;

/**
 * Reply under the latest owner message in a DM turn, using the message itself when it starts a
 * topic. Read within the call's own statement, and only for an interactive DM turn.
 */
const dmThreadAsked = sql<string | null>`CASE
  WHEN ${agentSessions.kind} = 'dm' AND ${agentTurns.kind} = 'interactive' THEN (
    SELECT COALESCE(${messagingMessages.threadId}, ${messagingMessages.id})::text
    FROM ${agentWorkItems}
    INNER JOIN ${messagingMessages} ON ${messagingMessages.id} = (CASE
      WHEN ${agentWorkItems.source} = 'owner_message'
      THEN ${agentWorkItems.sourceRef}->>'messageId'
      ELSE ${agentWorkItems.sourceRef}->>'anchorMessageId' END)::uuid
    WHERE ${activeInput}
      AND ${inArray(agentWorkItems.source, ["owner_message", "answer", "approval_result"])}
      AND ${messagingMessages.conversationId} = ${agentSessions.originConversationId}
    ORDER BY ${agentWorkItems.createdAt} DESC, ${agentWorkItems.id} DESC
    LIMIT 1
  ) END`;

export type AgentCaller = {
  organizationId: string;
  userId: string;
  installationId?: string | undefined;
} & (
  | { actorEntityId: string; userAgentId?: never }
  | { userAgentId: string; actorEntityId?: never }
);

/** The optional apps the organization has enabled, as `enabledApps` reads them. */
const enabledOptionalApps = sql<OptionalAppId[]>`ARRAY(
  SELECT ${organizationApps.appId} FROM ${organizationApps}
  WHERE ${organizationApps.organizationId} = ${member.organizationId}
    AND ${organizationApps.enabled}
    AND ${inArray(organizationApps.appId, [...optionalAppIds])}
)`;

/**
 * Resolves the calling agent's workspace, as `workspaceContext` does, and the turn its call names,
 * in one read. The owner names the agent by its actor or by its user agent. The workspace fails
 * first with AccessDeniedError; `live()` then checks the turn. With `apps`, the same read gives
 * the organization's enabled optional apps; otherwise `enabledApps` is null.
 */
export const resolveAgentCallEffect = Effect.fn("resolveAgentCallEffect")(function* (
  db: DatabaseExecutor,
  caller: AgentCaller,
  context: TurnContext,
  options: { apps?: boolean } = {},
) {
  const { installationId } = caller;
  const [row] = yield* step(() =>
    db
      .select({
        ...agentWorkspace.selection,
        turn: agentTurns,
        session: agentSessions,
        unexpired: sql<boolean>`${agentTurns.leaseExpiresAt} > clock_timestamp()`,
        review: sql<
          "setup" | "weekly" | null
        >`( ${automaticAncestors(agentTurns.id, agentSessions.id)}
        select max(i.source_ref->>'reason') from ancestors a join ${agentWorkItems} i on i.turn_id=a.id
        where i.session_id=${agentSessions.id} and i.source='subscription_review'
        and i.status in ('submitted','consumed','uncertain') and not i.held)`,
        addressed: sql<boolean>`exists (select 1 from ${agentWorkItems}
        where ${activeInput} and ${agentWorkItems.source}='owner_message')`,
        watchRecord: agentSubscriptions.scopeEntityId,
        watchConversation: agentSubscriptions.scopeConversationId,
        watchThread: agentSubscriptions.scopeThreadId,
        taskAllowed: currentTaskScope(agentTurns.sessionId),
        sourceCurrent: sql<boolean>`${liveParent(agentTurns.sessionId)}
        and ${activeLineage(agentTurns.id, agentTurns.sessionId)}
         and not ${upstreamHeld(agentTurns)}
         and ${collaborationLive(db, agentTurns.collaborationRootTurnId)}
         and not exists (select 1 from ${agentWorkItems}
           where ${activeInput} and ${agentWorkItems.source}='agent_message' and not (${liveDelegation(db)}))`,
        needsReportApproval: sql<boolean>`case ${agentSessions.kind}
        when 'routine' then exists (select 1 from ${agentRoutines} r
          where 'routine:' || r.id=${agentSessions.key} and r.revision=${agentSessions.sourceRevision} and not r.allow_report)
        when 'subscription' then exists (select 1 from ${agentSubscriptions} s
          where 'subscription:' || s.id=${agentSessions.key} and s.revision=${agentSessions.sourceRevision} and not s.allow_report)
        else false end`,
        privateDestination,
        proactiveEnabled: userAgents.proactiveEnabled,
        homeDeviceId: userAgents.homeDeviceId,
        callerDeviceId: desktopDevices.id,
        dmThreadAsked,
        enabledApps: options.apps ? enabledOptionalApps : sql<null>`NULL`,
      })
      .from(user)
      .innerJoin(member, agentWorkspace.member)
      .innerJoin(
        actors,
        agentWorkspace.actors(
          caller.actorEntityId === undefined
            ? eq(actors.userAgentId, caller.userAgentId)
            : eq(actors.entityId, caller.actorEntityId),
        ),
      )
      .innerJoin(userAgents, agentWorkspace.userAgents)
      .innerJoin(entities, agentWorkspace.entities)
      .leftJoin(
        agentTurns,
        and(
          eq(agentTurns.id, context.turnId),
          eq(agentTurns.organizationId, member.organizationId),
          eq(agentTurns.ownerUserId, user.id),
          eq(agentTurns.agentActorEntityId, actors.entityId),
          eq(agentTurns.userAgentId, userAgents.id),
        ),
      )
      .leftJoin(agentSessions, eq(agentSessions.id, agentTurns.sessionId))
      .leftJoin(
        agentSubscriptions,
        and(
          eq(agentSubscriptions.userAgentId, agentTurns.userAgentId),
          eq(agentSubscriptions.organizationId, agentTurns.organizationId),
          eq(agentSubscriptions.revision, agentSessions.sourceRevision),
          sql`${agentSessions.key}='subscription:' || ${agentSubscriptions.id}`,
        ),
      )
      .leftJoin(
        desktopDevices,
        installationId
          ? and(
              eq(desktopDevices.userId, user.id),
              eq(desktopDevices.installationId, installationId),
            )
          : sql`false`,
      )
      .where(agentWorkspace.where(caller)),
  );
  if (!row) return yield* failWork(new AccessDeniedError());
  const workspace = resolvedAgentWorkspace(db, caller, row);
  const sourceThreads =
    row.session?.kind === "subscription"
      ? yield* requireWatchAccess(db, caller, row.session, context.turnId)
      : undefined;
  return {
    ...workspace,
    /** The caller's identity as the agent's actor. */
    identity: {
      organizationId: caller.organizationId,
      userId: caller.userId,
      actorEntityId: workspace.actor.entityId,
    },
    enabledApps: row.enabledApps,
    live: () => ({ ...liveTurnOf(row, context), sourceThreads }),
  };
});

export function resolveAgentCall(...args: Parameters<typeof resolveAgentCallEffect>) {
  return runWorkflow(resolveAgentCallEffect(...args));
}

export type AgentCall = Awaited<ReturnType<typeof resolveAgentCall>>;

export const requireTurnPlaces = Effect.fn("requireTurnPlaces")(function* (
  db: DatabaseExecutor,
  identity: SessionIdentity,
  turn: ServerTurn,
) {
  const { origin, destination } = turn;
  if (origin) yield* step(() => requirePlace(db, identity, origin));
  if (destination) yield* step(() => requirePlace(db, identity, destination));
});

// The result DM can remain readable after the watch or its matched evidence is lost.
// A retry or timer still acts on the original batch.
const requireWatchAccess = Effect.fn("requireWatchAccess")(function* (
  db: DatabaseExecutor,
  owner: SessionIdentity,
  session: typeof agentSessions.$inferSelect,
  turnId: string,
) {
  const inputs = yield* step(() =>
    db
      .select({ sessionId: agentWorkItems.sessionId, sourceRef: agentWorkItems.sourceRef })
      .from(agentWorkItems)
      .where(
        and(
          eq(agentWorkItems.sessionId, session.id),
          eq(agentWorkItems.source, "subscription_event"),
          inArray(agentWorkItems.status, ["submitted", "consumed", "uncertain"]),
          sql`${agentWorkItems.turnId} in (
          ${automaticAncestors(sql`${turnId}`, sql`${session.id}`)}
          select id from ancestors
        )`,
        ),
      ),
  );
  const { organizationId, userId } = owner;
  const visible = yield* step(() => sourceFacts(db, { organizationId, userId }, [session], inputs));
  if (!visible(session) || !inputs.every(visible.canRead))
    return yield* failWork(new AccessDeniedError());
  return inputs.flatMap(({ sourceRef }) =>
    sourceRef.source === "subscription_event" && sourceRef.thread ? [sourceRef.thread.id] : [],
  );
});

/**
 * Where a reply posts: the turn's thread, or the thread reply.to names. It posts at the top level
 * only when the agent sets topLevel.
 */
export function replyTarget(
  turn: ServerTurn,
  to: { conversationId: string; threadId?: string } | undefined,
  topLevel = false,
): TurnPlace {
  if (to) return { conversationId: to.conversationId, threadId: chosenThread(to, topLevel) };
  const place = turnPlace(turn);
  if (!place) throw new ValidationError("This turn has no place to reply. Set to.");
  if (topLevel) return { conversationId: place.conversationId, threadId: null };
  if (!place.threadId)
    throw new ValidationError(
      "This turn has no thread to reply in. Set topLevel to post a new top-level message, or set to.",
    );
  return place;
}

/** The thread reply.to names, or null for a new top-level message with topLevel. */
export function chosenThread(to: { threadId?: string }, topLevel: boolean) {
  if (topLevel && to.threadId) throw new ValidationError("Set to.threadId or topLevel, not both.");
  if (!topLevel && !to.threadId)
    throw new ValidationError(
      "Set to.threadId to a root message in the destination to reply in its thread, or set topLevel to post a new top-level message.",
    );
  return to.threadId ?? null;
}

export function turnPlace(turn: ServerTurn): TurnPlace | null {
  if (turn.sessionKind === "routine" || turn.sessionKind === "subscription")
    return turn.destination;
  if (turn.kind === "unattended" && turn.destination) return turn.destination;
  return turn.origin ?? turn.destination ?? null;
}
