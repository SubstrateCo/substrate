import type { TurnContext, TurnPlace } from "@substrate/contracts/agent-tools";
import {
  liveTurnStatuses,
  type AgentSessionKind,
  type InboxStatus,
  type SubscriptionLevel,
} from "@substrate/contracts/agent-work";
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
import { requirePlace } from "../../agent-work/place";
import { agentSessions } from "../../agent-work/queue/sessions.schema";
import { agentWorkItems } from "../../agent-work/queue/work-items.schema";
import { agentSubscriptions } from "../../agent-work/subscriptions/subscriptions.schema";
import { agentTurns } from "../../agent-work/turns/turns.schema";
import { messagingMessages } from "../../messaging/schema";
import { and, eq, inArray, notInArray, sql } from "drizzle-orm";

export interface ServerTurn {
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
  if (turn.leaseDeviceId !== row.callerDeviceId || row.homeDeviceId !== row.callerDeviceId) {
    if (!liveTurnStatuses.includes(turn.status)) throw new ConflictError(turnEnded);
    throw new AccessDeniedError();
  }
  if (!liveTurnStatuses.includes(turn.status) || turn.attempt !== context.attempt)
    throw new ConflictError(turnEnded);
  const origin = place(session.originConversationId, session.originThreadId);
  return {
    turnId: turn.id,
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

const unusedItemStatuses: readonly InboxStatus[] = ["dropped", "superseded", "expired"];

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
    WHERE ${agentWorkItems.turnId} = ${agentTurns.id}
      AND ${inArray(agentWorkItems.source, ["owner_message", "answer", "approval_result"])}
      AND ${messagingMessages.conversationId} = ${agentSessions.originConversationId}
      AND ${notInArray(agentWorkItems.status, [...unusedItemStatuses])}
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

/**
 * The level the turn runs at, as `subscriptionTurnLevel` decides it: null outside subscription
 * sessions, and observe when the key names no active subscription of the turn's agent.
 */
const subscriptionLevel = sql<SubscriptionLevel | null>`CASE
  WHEN ${agentSessions.kind} = 'subscription' THEN COALESCE((
    SELECT ${agentSubscriptions.level} FROM ${agentSubscriptions}
    WHERE ${agentSubscriptions.id} = CASE
        WHEN ${agentSessions.key} ~ '^subscription:[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
        THEN substr(${agentSessions.key}, 14)::uuid END
      AND ${agentSubscriptions.userAgentId} = ${agentTurns.userAgentId}
      AND ${agentSubscriptions.status} = 'active'
  ), 'observe') END`;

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
export async function resolveAgentCall(
  db: DatabaseExecutor,
  caller: AgentCaller,
  context: TurnContext,
  options: { apps?: boolean } = {},
) {
  const { installationId } = caller;
  const [row] = await db
    .select({
      ...agentWorkspace.selection,
      turn: agentTurns,
      session: agentSessions,
      homeDeviceId: userAgents.homeDeviceId,
      callerDeviceId: desktopDevices.id,
      dmThreadAsked,
      subscriptionLevel,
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
      desktopDevices,
      installationId
        ? and(eq(desktopDevices.userId, user.id), eq(desktopDevices.installationId, installationId))
        : sql`false`,
    )
    .where(agentWorkspace.where(caller));
  if (!row) throw new AccessDeniedError();
  const workspace = resolvedAgentWorkspace(db, caller, row);
  return {
    ...workspace,
    /** The caller's identity as the agent's actor. */
    identity: {
      organizationId: caller.organizationId,
      userId: caller.userId,
      actorEntityId: workspace.actor.entityId,
    },
    enabledApps: row.enabledApps,
    /** The level of the named turn, read with it; meaningful once `live()` accepted the turn. */
    subscriptionLevel: row.subscriptionLevel,
    live: () => liveTurnOf(row, context),
  };
}

export type AgentCall = Awaited<ReturnType<typeof resolveAgentCall>>;

export async function requireTurnPlaces(
  db: DatabaseExecutor,
  identity: SessionIdentity,
  turn: ServerTurn,
) {
  if (turn.origin) await requirePlace(db, identity, turn.origin);
  if (turn.destination) await requirePlace(db, identity, turn.destination);
}

export function replyTarget(
  turn: ServerTurn,
  to: { conversationId: string; threadId?: string } | undefined,
): TurnPlace & { threadId: string } {
  const target = to
    ? { conversationId: to.conversationId, threadId: to.threadId }
    : turnPlace(turn);
  if (!target) throw new ValidationError("This turn has no place to reply. Set to.");
  if (!target.threadId)
    throw new ValidationError(
      "Agents can only reply in threads, including in DMs. Set to.threadId to a root message in the destination conversation.",
    );
  return { conversationId: target.conversationId, threadId: target.threadId };
}

export function turnPlace(turn: ServerTurn): TurnPlace | null {
  if (turn.kind === "unattended" && turn.destination) return turn.destination;
  return turn.origin ?? turn.destination ?? null;
}
