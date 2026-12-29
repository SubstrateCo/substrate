import type {
  MeetingDirection,
  MeetingDurationMinutes,
  MeetingSnapshot,
  MeetingTrackKind,
  meetingHeartbeatInput,
  meetingExtendInput,
  meetingParticipantInput,
  meetingPublishInput,
  meetingSubscribeInput,
} from "@substrate/contracts/meetings";
import { realtimeKeys } from "@substrate/contracts/realtime";

import { commit, committedWrite, effectsFor } from "../../core/effects";
import type { DatabaseExecutor } from "../../core/executor";
import { RepositoryContext } from "../../core/repository-context";
import type { SessionIdentity } from "../../core/session/identity";
import type { ResolvedWorkspace } from "../../core/session/workspace";
import { AccessDeniedError, ConflictError, ValidationError } from "../../errors";
import { guardConversationWrite, threadRoot } from "../messaging/access";
import { channelArchivedAt, requireActiveChannel } from "../messaging/channel-record";
import { trackMessages } from "../messaging/messages/analytics";
import { messagingConversations, messagingMessages } from "../messaging/schema";
import { messageChangeHints } from "../realtime/routing";
import {
  liveCallId,
  meetingMembers,
  meetingSession,
  resolvedMeetingSession,
  type MeetingMemberScope,
  type MeetingSession,
} from "./access";
import { demanded, receives } from "./demand";
import {
  hasAnyPendingMeetingRings,
  needsRingReconciliation,
  reconcileMeetingRings,
  ringMeetingMembers,
} from "./rings/rings";
import { meetingRings } from "./rings/rings.schema";
import {
  meetingCalls,
  meetingConnections,
  meetingDemands,
  meetingEndpoints,
  meetingTracks,
} from "./schema";
import { conversationCallSummaries } from "./summaries";
import { meetingUsageSessions } from "./usage.schema";
import {
  and,
  eq,
  exists,
  getTableColumns,
  gt,
  inArray,
  isNotNull,
  isNull,
  ne,
  or,
  sql,
  type Table,
} from "drizzle-orm";
import type { z } from "zod";

export const meetingHeartbeatLifetimeMs = 20_000;
const meetingOperationLifetimeMs = 30_000;
type Call = typeof meetingCalls.$inferSelect;
type Endpoint = typeof meetingEndpoints.$inferSelect;
type Connection = typeof meetingConnections.$inferSelect;
type Track = typeof meetingTracks.$inferSelect;
type ParticipantInput = z.output<typeof meetingParticipantInput>;
type MediaInput = ParticipantInput & { connectionId?: string };
type ConnectedMediaInput = ParticipantInput & { connectionId: string };
type ReceiveDirection = Exclude<MeetingDirection, "send">;
type MediaReservation =
  | [
      input: ConnectedMediaInput,
      operation: "publish",
      data: z.output<typeof meetingPublishInput>,
      direction?: "send" | "duplex",
      trackIds?: never,
      publicationNames?: { mid: string; trackName: string }[],
      awaitMedia?: boolean,
    ]
  | [
      input: ConnectedMediaInput,
      operation: "subscribe",
      data: z.input<typeof meetingSubscribeInput>,
      direction?: ReceiveDirection,
    ]
  | [
      input: MediaInput,
      operation: "connect" | "replace",
      data: undefined,
      direction: MeetingDirection,
    ]
  | [
      input: ConnectedMediaInput,
      operation: "renegotiate",
      data: undefined,
      direction: MeetingDirection,
    ]
  | [
      input: ConnectedMediaInput,
      operation: "quality",
      data: undefined,
      direction: ReceiveDirection,
      trackIds: string[],
    ]
  | [
      input: ConnectedMediaInput,
      operation: "close",
      data: undefined,
      direction: MeetingDirection,
      trackIds: string[],
    ];

function connectionIn(
  connections: readonly Connection[],
  endpointId: string,
  connectionId: string | undefined,
  direction: MeetingDirection,
  allowRetired = false,
) {
  if (!connectionId) throw new AccessDeniedError();
  const connection = connections.find(
    (item) =>
      item.id === connectionId &&
      item.endpointId === endpointId &&
      (item.direction === direction || item.direction === "duplex"),
  );
  if (!connection) throw new AccessDeniedError();
  if (connection.retiredAt && !allowRetired)
    throw new ConflictError("This media connection retired. Create a replacement connection.");
  return connection;
}

export async function claimCall(db: DatabaseExecutor, call: Call) {
  const [claimed] = await db
    .update(meetingCalls)
    .set({ version: sql`${meetingCalls.version} + 1` })
    .where(eq(meetingCalls.id, call.id))
    .returning();
  if (!claimed) throw new AccessDeniedError();
  return claimed;
}

async function claimConnectionCall(db: DatabaseExecutor, connectionId: string) {
  const [row] = await db
    .select({ call: meetingCalls })
    .from(meetingCalls)
    .innerJoin(meetingEndpoints, eq(meetingEndpoints.callId, meetingCalls.id))
    .innerJoin(meetingConnections, eq(meetingConnections.endpointId, meetingEndpoints.id))
    .where(eq(meetingConnections.id, connectionId));
  if (row) await claimCall(db, row.call);
}

/** A column value as `json_agg` returns it: the meeting tables hold no JSON columns. */
type JsonColumnValue = string | number | boolean | null;
type JsonRow = Partial<Record<string, JsonColumnValue>>;
type CallMediaState = Pick<
  Awaited<ReturnType<typeof callState>>,
  "endpoints" | "tracks" | "demands"
>;

/** Rows that `json_agg` returned, mapped back through the table's columns as a select maps them. */
function fromJson<T extends Table>(table: T, rows: JsonRow[] | null): T["$inferSelect"][] {
  const columns = Object.entries(getTableColumns(table));
  const mapped = (rows ?? []).map((row) =>
    Object.fromEntries(
      columns.map(([key, column]) => {
        const value = row[column.name] ?? null;
        return [key, value === null ? null : column.mapFromDriverValue(value)];
      }),
    ),
  );
  // SAFETY: each row has every column of the table, mapped as Drizzle maps a select.
  return mapped as T["$inferSelect"][];
}
/**
 * A call's endpoints, tracks, demands and connections, in one statement. Closed tracks stay out:
 * they pile up over a long call and no check reads them, except closing tracks by id and matching
 * mids, which ask for them with `closedTracks`.
 */
export async function callState(db: DatabaseExecutor, call: Call, closedTracks = false) {
  const [row] = await db.execute<{
    endpoints: JsonRow[] | null;
    tracks: JsonRow[] | null;
    demands: JsonRow[] | null;
    connections: JsonRow[] | null;
  }>(sql`
    WITH endpoint AS (SELECT * FROM ${meetingEndpoints} WHERE ${meetingEndpoints.callId} = ${call.id})
    SELECT
      (SELECT json_agg(endpoint ORDER BY endpoint.id) FROM endpoint) AS endpoints,
      (SELECT json_agg(track) FROM ${meetingTracks} track
        WHERE track.endpoint_id IN (SELECT id FROM endpoint)
          ${closedTracks ? sql`` : sql`AND track.state <> 'closed'`}) AS tracks,
      (SELECT json_agg(demand) FROM ${meetingDemands} demand
        WHERE demand.receiver_endpoint_id IN (SELECT id FROM endpoint)) AS demands,
      (SELECT json_agg(connection) FROM ${meetingConnections} connection
        WHERE connection.endpoint_id IN (SELECT id FROM endpoint)) AS connections`);
  return {
    endpoints: fromJson(meetingEndpoints, row?.endpoints ?? null),
    tracks: fromJson(meetingTracks, row?.tracks ?? null),
    demands: fromJson(meetingDemands, row?.demands ?? null),
    connections: fromJson(meetingConnections, row?.connections ?? null),
  };
}

async function closeTracks(db: DatabaseExecutor, ids: string[]) {
  if (!ids.length) return;
  for (const state of ["active", "pending"] as const) {
    const closed = await db
      .update(meetingTracks)
      .set({ state: "closing" })
      .where(
        and(
          eq(meetingTracks.state, state),
          sql`(${inArray(meetingTracks.id, ids)} OR ${inArray(meetingTracks.sourceTrackId, ids)})`,
        ),
      )
      .returning();
    if (state === "active")
      await hintEndpoints(
        db,
        closed.filter((track) => !track.sourceTrackId).map((track) => track.endpointId),
      );
  }
}

/**
 * A change of the call itself. `inCall` marks participant-only changes to tracks or receive state.
 * Roster changes, starts and ends have no scope.
 */
function hintCall(
  db: DatabaseExecutor,
  call: Pick<Call, "conversationId"> & Partial<Pick<Call, "endedAt">>,
  inCall = true,
) {
  if (call.conversationId)
    effectsFor(db).hint({
      audience: realtimeKeys.conversation(call.conversationId),
      domain: "meetings",
      ...(inCall && !call.endedAt && { scope: "call" as const }),
    });
}

function hintCallMessage(db: DatabaseExecutor, call: Call) {
  if (call.conversationId && call.messageId)
    effectsFor(db).hint({
      audience: realtimeKeys.conversation(call.conversationId),
      domain: "messaging",
      messageId: call.messageId,
      threadId: call.scopeThreadId,
    });
}

async function hintEndpoint(db: DatabaseExecutor, endpointId: string) {
  await hintEndpoints(db, [endpointId]);
}

async function hintEndpoints(db: DatabaseExecutor, endpointIds: string[]) {
  if (!endpointIds.length) return;
  const calls = await db
    .selectDistinct({ conversationId: meetingCalls.conversationId })
    .from(meetingCalls)
    .innerJoin(meetingEndpoints, eq(meetingEndpoints.callId, meetingCalls.id))
    .where(inArray(meetingEndpoints.id, [...new Set(endpointIds)]));
  for (const call of calls) hintCall(db, call);
}

async function retireEndpoint(
  db: DatabaseExecutor,
  endpoint: Endpoint,
  removed = false,
  call?: Call,
) {
  const [updated] = await db
    .update(meetingEndpoints)
    .set({
      endedAt: endpoint.endedAt ?? new Date(),
      removed: endpoint.removed || removed,
    })
    .where(and(eq(meetingEndpoints.id, endpoint.id), isNull(meetingEndpoints.endedAt)))
    .returning();
  const demands = await db
    .delete(meetingDemands)
    .where(
      sql`${meetingDemands.receiverEndpointId} = ${endpoint.id} OR ${meetingDemands.sourceEndpointId} = ${endpoint.id}`,
    )
    .returning();
  if (updated || demands.length) {
    if (call) hintCall(db, call, !updated);
    else await hintEndpoint(db, endpoint.id);
  }
  if (updated && call) hintCallMessage(db, call);
  const tracks = await db
    .select()
    .from(meetingTracks)
    .where(eq(meetingTracks.endpointId, endpoint.id));
  await closeTracks(
    db,
    tracks.filter((t) => t.state === "active" || t.state === "pending").map((t) => t.id),
  );
  await db
    .update(meetingConnections)
    .set({ retiredAt: new Date(), cleanupAt: new Date() })
    .where(
      and(eq(meetingConnections.endpointId, endpoint.id), isNull(meetingConnections.retiredAt)),
    );
}

async function retireConnection(
  db: DatabaseExecutor,
  connection: Connection,
  call?: Pick<Call, "conversationId">,
  preserveDemand = false,
) {
  const [retired] = await db
    .update(meetingConnections)
    .set({ retiredAt: new Date(), cleanupAt: new Date() })
    .where(and(eq(meetingConnections.id, connection.id), isNull(meetingConnections.retiredAt)))
    .returning();
  if (!retired) return;
  if (connection.direction !== "send" && !preserveDemand) {
    const changed = await db
      .update(meetingEndpoints)
      .set({ receiveAudio: false, receiveVideo: false, receiveScreen: false })
      .where(
        and(
          eq(meetingEndpoints.id, connection.endpointId),
          sql`(${meetingEndpoints.receiveAudio} OR ${meetingEndpoints.receiveVideo} OR ${meetingEndpoints.receiveScreen})`,
        ),
      )
      .returning();
    const demands = await db
      .delete(meetingDemands)
      .where(eq(meetingDemands.receiverEndpointId, connection.endpointId))
      .returning();
    if (changed.length || demands.length) {
      if (call) hintCall(db, call);
      else await hintEndpoint(db, connection.endpointId);
    }
  }
  const tracks = await db
    .select()
    .from(meetingTracks)
    .where(eq(meetingTracks.connectionId, connection.id));
  await closeTracks(
    db,
    tracks
      .filter((track) => track.state === "active" || track.state === "pending")
      .map((track) => track.id),
  );
}

type Members = Awaited<ReturnType<typeof meetingMembers>>;

function endpointExpired(endpoint: Endpoint, members: Members) {
  return (
    endpoint.heartbeatAt.getTime() < Date.now() - meetingHeartbeatLifetimeMs ||
    !members.some((m) => m.actorId === endpoint.actorEntityId)
  );
}

function operationExpired(connection: Connection) {
  return (
    !connection.retiredAt &&
    connection.operationUntil &&
    connection.operationUntil.getTime() < Date.now()
  );
}

/** Called under a call-version claim. State is fenced before any provider cleanup. */
export async function reconcileCall(
  db: DatabaseExecutor,
  call: Call,
  preloadedMembers?: Awaited<ReturnType<typeof meetingMembers>>,
  preloadedState?: CallMediaState,
  options?: { reconcileRings?: boolean; closedTracks?: boolean },
) {
  const members =
    preloadedMembers ??
    (call.conversationId ? await meetingMembers(db, call.conversationId, { callId: call.id }) : []);
  let { endpoints, tracks, demands, connections } = preloadedState
    ? {
        ...preloadedState,
        connections: preloadedState.endpoints.length
          ? await db
              .select()
              .from(meetingConnections)
              .where(
                inArray(
                  meetingConnections.endpointId,
                  preloadedState.endpoints.map((endpoint) => endpoint.id),
                ),
              )
          : [],
      }
    : await callState(db, call, options?.closedTracks);
  let retired = false;
  for (const endpoint of endpoints) {
    if (endpoint.endedAt) continue;
    if (call.endedAt || endpointExpired(endpoint, members)) {
      await retireEndpoint(db, endpoint, false, call);
      retired = true;
    }
  }
  for (const connection of connections) {
    if (operationExpired(connection)) {
      await retireConnection(db, connection, call);
      retired = true;
    }
  }
  if (retired)
    ({ endpoints, tracks, demands, connections } = await callState(
      db,
      call,
      options?.closedTracks,
    ));
  const live = endpoints.filter((e) => !e.endedAt);
  const closing = tracksToClose(live, { tracks, demands, connections });
  await closeTracks(db, closing);
  let ended = false;
  const timedOut = call.endsAt !== null && call.endsAt.getTime() <= Date.now();
  if (
    !call.endedAt &&
    (timedOut || !live.length || !members.some((m) => m.actorId === call.hostActorEntityId))
  ) {
    const endedAt = timedOut ? call.endsAt! : new Date();
    await db.update(meetingCalls).set({ endedAt }).where(eq(meetingCalls.id, call.id));
    hintCall(db, call, false);
    call.endedAt = endedAt;
    for (const endpoint of live) await retireEndpoint(db, endpoint, false, call);
    hintCallMessage(db, call);
    ended = true;
  }
  if (closing.length || ended)
    ({ endpoints, tracks, demands, connections } = await callState(
      db,
      call,
      options?.closedTracks,
    ));
  if (options?.reconcileRings !== false)
    await reconcileMeetingRings(db, call.id, { call, members, endpoints });
  return {
    call,
    members,
    ended: !!call.endedAt,
    /** Whether this run retired, closed or ended anything. */
    changed: retired || closing.length > 0 || ended,
    endpoints,
    tracks,
    demands,
    connections,
  };
}

function tracksToClose(
  live: Endpoint[],
  { tracks, demands, connections }: Omit<Awaited<ReturnType<typeof callState>>, "endpoints">,
) {
  const closing: string[] = [];
  for (const track of tracks) {
    if (track.state !== "active" && track.state !== "pending") continue;
    const endpoint = live.find((e) => e.id === track.endpointId);
    const source = track.sourceTrackId ? tracks.find((t) => t.id === track.sourceTrackId) : track;
    if (!endpoint || !source) {
      closing.push(track.id);
      continue;
    }
    const hasDemand = demanded(
      live,
      demands,
      source.endpointId,
      source.kind,
      track.sourceTrackId ? endpoint.id : undefined,
    );
    // The SDK consumes demand changes and negotiates its own track teardown.
    // Invalidating a pending negotiation here poisons its otherwise healthy peer.
    const sdkTrack = connections.some(
      (connection) => connection.id === track.connectionId && connection.direction === "duplex",
    );
    if ((track.sourceTrackId && source.state !== "active") || (!hasDemand && !sdkTrack))
      closing.push(track.id);
  }
  return closing;
}

async function snapshotOf(
  db: DatabaseExecutor,
  conversationId: string,
  preloaded?: {
    call: Call;
    members: Awaited<ReturnType<typeof meetingMembers>>;
  } & CallMediaState &
    Partial<Pick<Awaited<ReturnType<typeof callState>>, "connections">>,
  threadId?: string,
  suppliedMembers?: Awaited<ReturnType<typeof meetingMembers>>,
): Promise<MeetingSnapshot> {
  const call =
    preloaded?.call ??
    (
      await db
        .select()
        .from(meetingCalls)
        .where(
          and(
            eq(meetingCalls.conversationId, conversationId),
            isNull(meetingCalls.endedAt),
            threadId
              ? eq(meetingCalls.scopeThreadId, threadId)
              : isNull(meetingCalls.scopeThreadId),
          ),
        )
    )[0];
  if (!call || call.endedAt) return { availability: "available", conversationId, call: null };
  const endpoints =
    preloaded?.endpoints ??
    (await db
      .select()
      .from(meetingEndpoints)
      .where(eq(meetingEndpoints.callId, call.id))
      .orderBy(meetingEndpoints.id));
  const ids = endpoints.map((endpoint) => endpoint.id);
  const [tracks, demands, members] = await Promise.all([
    preloaded?.tracks ??
      (ids.length
        ? db
            .select()
            .from(meetingTracks)
            .where(and(inArray(meetingTracks.endpointId, ids), ne(meetingTracks.state, "closed")))
        : []),
    preloaded?.demands ??
      (ids.length
        ? db.select().from(meetingDemands).where(inArray(meetingDemands.receiverEndpointId, ids))
        : []),
    preloaded?.members ?? suppliedMembers ?? meetingMembers(db, conversationId),
  ]);
  const memberIds = new Set(members.map((m) => m.actorId));
  const live = endpoints.filter((e) => !e.endedAt && memberIds.has(e.actorEntityId));
  const kinds: MeetingTrackKind[] = ["audio", "video", "screen"];
  const connectionIds = [
    ...new Set(
      tracks.filter((track) => track.providerTrackName).map((track) => track.connectionId),
    ),
  ];
  const mediaConnections =
    preloaded?.connections ??
    (connectionIds.length
      ? await db
          .select()
          .from(meetingConnections)
          .where(inArray(meetingConnections.id, connectionIds))
      : []);
  return {
    availability: "available",
    conversationId,
    call: {
      id: call.id,
      threadId: call.threadId ?? undefined,
      scopeThreadId: call.scopeThreadId ?? undefined,
      hostActorId: call.hostActorEntityId,
      startedAt: call.startedAt.toISOString(),
      endsAt: call.endsAt?.toISOString(),
      revision: call.version,
      participants: live.map((e) => ({
        id: e.id,
        actorId: e.actorEntityId,
        displayName: members.find((m) => m.actorId === e.actorEntityId)!.displayName,
        isHost: e.actorEntityId === call.hostActorEntityId,
        receiveAudio: e.receiveAudio,
        receiveVideo: e.receiveVideo,
        receiveScreen: e.receiveScreen,
        sources: {
          microphone: e.microphoneEnabled,
          camera: e.cameraEnabled,
          screen: e.screenEnabled,
        },
        publishKinds: kinds.filter((kind) => demanded(live, demands, e.id, kind)),
      })),
      tracks: tracks
        .filter(
          (t) =>
            !t.sourceTrackId &&
            t.state === "active" &&
            !t.awaitingMedia &&
            live.some((e) => e.id === t.endpointId),
        )
        .map((t) => {
          const sessionId = mediaConnections.find(
            (connection) => connection.id === t.connectionId,
          )?.providerSessionId;
          return {
            id: t.id,
            participantId: t.endpointId,
            kind: t.kind,
            media:
              sessionId && t.providerTrackName
                ? { sessionId, trackName: t.providerTrackName, location: "remote" as const }
                : undefined,
          };
        }),
    },
  };
}

export function createMeetingRepository(db: DatabaseExecutor, identity: SessionIdentity) {
  return meetingRepository(db, identity, meetingSession(db, identity));
}

export function createResolvedMeetingRepository(
  db: DatabaseExecutor,
  identity: SessionIdentity,
  resolved: ResolvedWorkspace,
) {
  return meetingRepository(db, identity, resolvedMeetingSession(db, identity, resolved));
}

function meetingRepository(
  db: DatabaseExecutor,
  identity: SessionIdentity,
  session: MeetingSession,
) {
  const { run, workspace: resolveWorkspace } = session;
  /**
   * The conversation and the caller's membership. `members` holds the caller and, for `call`, the
   * people its checks need; "all" holds every member, which ringing a conversation needs.
   */
  async function access(
    tx: DatabaseExecutor,
    conversationId: string,
    threadId?: string,
    call?: Omit<MeetingMemberScope, "actorIds"> | "all",
  ) {
    const resolved = await resolveWorkspace(tx);
    const [channel] = await tx
      .select({ ...getTableColumns(messagingConversations), archivedAt: channelArchivedAt() })
      .from(messagingConversations)
      .where(eq(messagingConversations.id, conversationId));
    const members = await meetingMembers(
      tx,
      conversationId,
      call === "all" ? undefined : { actorIds: [resolved.context.scope.actorEntityId], ...call },
    );
    const member = members.find(
      (m) =>
        m.actorId === resolved.context.scope.actorEntityId &&
        m.organizationId === identity.organizationId,
    );
    if (!channel || !member) throw new AccessDeniedError();
    if (threadId) {
      const [root] = await tx
        .select({ id: messagingMessages.id })
        .from(messagingMessages)
        .where(and(threadRoot(conversationId, threadId), isNull(messagingMessages.deletedAt)));
      if (!root)
        throw new ValidationError("Thread must be a live root message in this conversation.");
    }
    return { channel, member, members };
  }
  async function sourceThread(tx: DatabaseExecutor, conversationId: string, threadId?: string) {
    if (!threadId) return undefined;
    const [call] = await tx
      .select({ id: meetingCalls.id })
      .from(meetingCalls)
      .where(
        and(
          eq(meetingCalls.conversationId, conversationId),
          eq(meetingCalls.messageId, threadId),
          isNull(meetingCalls.scopeThreadId),
          isNull(meetingCalls.endedAt),
        ),
      );
    return call ? undefined : threadId;
  }
  function withCall<T>(
    input: { conversationId: string; callId?: string },
    work: (
      tx: DatabaseExecutor,
      call: Call,
      actorId: string,
      state: Awaited<ReturnType<typeof reconcileCall>>,
    ) => Promise<T>,
    options?: { reconcileRings?: boolean; closedTracks?: boolean },
  ) {
    return run(async (tx) => {
      const [candidate] = await tx
        .select()
        .from(meetingCalls)
        .where(
          and(
            eq(meetingCalls.conversationId, input.conversationId),
            input.callId ? eq(meetingCalls.id, input.callId) : isNull(meetingCalls.endedAt),
          ),
        );
      if (!candidate) {
        await access(tx, input.conversationId);
        throw new ConflictError("This meeting has ended.");
      }
      const call = await claimCall(tx, candidate);
      const { member, members } = await access(tx, input.conversationId, undefined, {
        callId: call.id,
      });
      if (call.endedAt) throw new ConflictError("This meeting has ended.");
      const state = await reconcileCall(tx, call, members, undefined, options);
      if (state.ended) throw new ConflictError("This meeting has ended.");
      return work(tx, call, member.actorId, state);
    });
  }
  function endpointIn(endpoints: readonly Endpoint[], actorId: string, participantId: string) {
    const endpoint = endpoints.find(
      (item) => item.id === participantId && item.actorEntityId === actorId && !item.endedAt,
    );
    if (!endpoint) throw new AccessDeniedError();
    return endpoint;
  }
  async function mediaEndpointFor(
    tx: DatabaseExecutor,
    endpoints: readonly Endpoint[],
    actorId: string,
    participantId: string,
  ) {
    const endpoint = endpointIn(endpoints, actorId, participantId);
    const [renewed] = await tx
      .update(meetingEndpoints)
      .set({ heartbeatAt: new Date() })
      .where(and(eq(meetingEndpoints.id, endpoint.id), isNull(meetingEndpoints.endedAt)))
      .returning();
    if (!renewed) throw new AccessDeniedError();
    return renewed;
  }
  return {
    async summaries() {
      await resolveWorkspace(db);
      return conversationCallSummaries(db, identity);
    },
    async verifyAccess(conversationId: string, threadId?: string) {
      await access(db, conversationId, threadId);
    },
    async enable(conversationId: string) {
      await access(db, conversationId);
      return { conversationId };
    },
    async snapshot(conversationId: string, threadId?: string) {
      const scope = await sourceThread(db, conversationId, threadId);
      const { members } = await access(db, conversationId, threadId, {
        liveCall: liveCallId(conversationId, scope),
      });
      return snapshotOf(db, conversationId, undefined, scope, members);
    },
    join(
      conversationId: string,
      turnUsername?: string,
      threadId?: string,
      expectedCallId?: string,
      durationMinutes?: MeetingDurationMinutes,
    ) {
      return run(async (tx) => {
        const initial = await access(tx, conversationId, threadId);
        threadId = await sourceThread(tx, conversationId, threadId);
        let existing: { id: string } | undefined;
        if (initial.channel.channelEntityId) {
          [existing] = await tx
            .select({ id: meetingCalls.id })
            .from(meetingCalls)
            .where(
              and(
                eq(meetingCalls.conversationId, conversationId),
                isNull(meetingCalls.endedAt),
                threadId
                  ? eq(meetingCalls.scopeThreadId, threadId)
                  : isNull(meetingCalls.scopeThreadId),
              ),
            );
          if (!existing) {
            await guardConversationWrite(tx, identity, initial.channel);
            await requireActiveChannel(tx, initial.channel);
          }
        }
        const startedAt = new Date();
        if (!expectedCallId && !existing)
          await tx
            .insert(meetingCalls)
            .values({
              organizationId: initial.channel.organizationId,
              conversationId,
              scopeThreadId: threadId,
              hostActorEntityId: initial.member.actorId,
              hostOrganizationId: initial.member.organizationId,
              startedAt,
              endsAt: durationMinutes
                ? new Date(startedAt.getTime() + durationMinutes * 60_000)
                : null,
            })
            .onConflictDoNothing();
        const [candidate] = await tx
          .select()
          .from(meetingCalls)
          .where(
            and(
              eq(meetingCalls.conversationId, conversationId),
              isNull(meetingCalls.endedAt),
              threadId
                ? eq(meetingCalls.scopeThreadId, threadId)
                : isNull(meetingCalls.scopeThreadId),
              expectedCallId ? eq(meetingCalls.id, expectedCallId) : undefined,
            ),
          );
        if (!candidate) throw new ConflictError("The meeting changed. Try again.");
        const call = await claimCall(tx, candidate);
        const { channel, member, members } = await access(
          tx,
          conversationId,
          threadId,
          call.messageId ? { callId: call.id } : "all",
        );
        if (call.endedAt || (call.endsAt && call.endsAt.getTime() <= Date.now()))
          throw new ConflictError("This meeting has ended.");
        const previous = await tx
          .select()
          .from(meetingEndpoints)
          .where(eq(meetingEndpoints.callId, call.id));
        if (previous.some((e) => e.actorEntityId === member.actorId && e.removed))
          throw new AccessDeniedError();
        const replaced = previous.filter((e) => e.actorEntityId === member.actorId && !e.endedAt);
        for (const endpoint of replaced) await retireEndpoint(tx, endpoint, false, call);
        const [endpoint] = await tx
          .insert(meetingEndpoints)
          .values({
            organizationId: channel.organizationId,
            callId: call.id,
            actorOrganizationId: member.organizationId,
            actorEntityId: member.actorId,
            turnUsername,
          })
          .returning();
        const state = await reconcileCall(tx, call, members);
        if (state.ended) throw new ConflictError("This meeting has ended.");
        if (!endpoint) throw new ConflictError("The meeting changed. Try again.");
        const started = !call.messageId;
        if (started) {
          const [message] = await tx
            .insert(messagingMessages)
            .values({
              conversationId,
              authorActorEntityId: member.actorId,
              authorOrganizationId: member.organizationId,
              body: "Started a call",
              threadId,
            })
            .returning();
          call.messageId = message!.id;
          trackMessages(
            new RepositoryContext(tx, {
              organizationId: member.organizationId,
              actorEntityId: member.actorId,
            }),
            "message_sent",
            [message!],
            channel,
            { system: true },
          );
          call.threadId = threadId ?? message!.id;
          await tx
            .update(meetingCalls)
            .set({
              messageId: call.messageId,
              threadId: call.threadId,
            })
            .where(eq(meetingCalls.id, call.id));
          for (const hint of messageChangeHints({
            conversationId,
            organizationId: channel.organizationId,
            messageId: message!.id,
            threadId: message!.threadId,
          }))
            effectsFor(tx).hint(hint);
          await ringMeetingMembers(tx, call, endpoint, members);
        }
        hintCall(tx, call, false);
        if (!started) hintCallMessage(tx, call);
        return {
          replacedParticipantIds: replaced.map((item) => item.id),
          participantId: endpoint.id,
          snapshot: await snapshotOf(tx, conversationId, state),
        };
      });
    },
    ice(input: ParticipantInput) {
      return withCall(input, async (_tx, _call, actorId, state) => {
        const endpoint = endpointIn(state.endpoints, actorId, input.participantId);
        return { turnUsername: endpoint.turnUsername };
      });
    },
    storeIce(input: ParticipantInput, previous: string | null, turnUsername?: string) {
      return withCall(input, async (tx, _call, actorId, state) => {
        const endpoint = endpointIn(state.endpoints, actorId, input.participantId);
        const [updated] = await tx
          .update(meetingEndpoints)
          .set({ turnUsername: turnUsername ?? null })
          .where(
            and(
              eq(meetingEndpoints.id, endpoint.id),
              previous === null
                ? isNull(meetingEndpoints.turnUsername)
                : eq(meetingEndpoints.turnUsername, previous),
              isNull(meetingEndpoints.endedAt),
            ),
          )
          .returning({ id: meetingEndpoints.id });
        if (!updated) throw new ConflictError("The meeting connection changed. Try again.");
      });
    },
    heartbeat(input: z.output<typeof meetingHeartbeatInput>) {
      return withCall(
        input,
        async (tx, call, actorId, state) => {
          const endpoint = endpointIn(state.endpoints, actorId, input.participantId);
          let changed =
            endpoint.receiveAudio !== input.receiveAudio ||
            endpoint.receiveVideo !== input.receiveVideo ||
            endpoint.receiveScreen !== input.receiveScreen ||
            endpoint.microphoneEnabled !== input.sources.microphone ||
            endpoint.cameraEnabled !== input.sources.camera ||
            endpoint.screenEnabled !== input.sources.screen;
          if (changed) hintCall(tx, call);
          const [renewed] = await tx
            .update(meetingEndpoints)
            .set({
              heartbeatAt: new Date(),
              receiveAudio: input.receiveAudio,
              receiveVideo: input.receiveVideo,
              receiveScreen: input.receiveScreen,
              microphoneEnabled: input.sources.microphone,
              cameraEnabled: input.sources.camera,
              screenEnabled: input.sources.screen,
            })
            .where(eq(meetingEndpoints.id, endpoint.id))
            .returning();
          state.endpoints = state.endpoints.map((e) => (e.id === endpoint.id ? renewed! : e));
          const { endpoints } = state;
          const demands = input.demands.filter(
            (d) =>
              d.participantId !== endpoint.id &&
              endpoints.some((e) => e.id === d.participantId && !e.endedAt) &&
              receives(input, d.kind),
          );
          const desired = new Map(demands.map((d) => [`${d.participantId}:${d.kind}`, d]));
          const existing = state.demands.filter((d) => d.receiverEndpointId === endpoint.id);
          if (
            existing.length !== desired.size ||
            existing.some((d) => !desired.has(`${d.sourceEndpointId}:${d.kind}`))
          ) {
            changed = true;
            hintCall(tx, call);
            await tx
              .delete(meetingDemands)
              .where(eq(meetingDemands.receiverEndpointId, endpoint.id));
            const inserted = desired.size
              ? await tx
                  .insert(meetingDemands)
                  .values(
                    [...desired.values()].map((d) => ({
                      organizationId: call.organizationId,
                      receiverEndpointId: endpoint.id,
                      sourceEndpointId: d.participantId,
                      kind: d.kind,
                    })),
                  )
                  .onConflictDoNothing()
                  .returning()
              : [];
            state.demands = [
              ...state.demands.filter((d) => d.receiverEndpointId !== endpoint.id),
              ...inserted,
            ];
          }
          const sending = new Set(input.sending);
          const withheld = state.tracks.filter(
            (t) =>
              t.endpointId === endpoint.id &&
              !t.sourceTrackId &&
              t.awaitingMedia &&
              !!t.providerTrackName &&
              sending.has(t.providerTrackName),
          );
          if (withheld.length) {
            const released = await tx
              .update(meetingTracks)
              .set({ awaitingMedia: false })
              .where(
                and(
                  inArray(
                    meetingTracks.id,
                    withheld.map((t) => t.id),
                  ),
                  eq(meetingTracks.endpointId, endpoint.id),
                ),
              )
              .returning();
            const byId = new Map(released.map((row) => [row.id, row]));
            state.tracks = state.tracks.map((t) => byId.get(t.id) ?? t);
            hintCall(tx, call);
          }
          if (!changed && !state.changed) return snapshotOf(tx, input.conversationId, state);
          const updated = await reconcileCall(tx, call, state.members, state);
          return snapshotOf(tx, input.conversationId, updated);
        },
        { reconcileRings: false },
      );
    },
    extend(input: z.output<typeof meetingExtendInput>) {
      return withCall(
        input,
        async (tx, call, actorId, state) => {
          endpointIn(state.endpoints, actorId, input.participantId);
          if (!call.endsAt) throw new ValidationError("This meeting has no time limit.");
          const [updated] = await tx
            .update(meetingCalls)
            .set({ endsAt: sql`${meetingCalls.endsAt} + ${input.minutes} * interval '1 minute'` })
            .where(
              and(
                eq(meetingCalls.id, call.id),
                isNull(meetingCalls.endedAt),
                sql`${meetingCalls.endsAt} > clock_timestamp()`,
              ),
            )
            .returning();
          if (!updated) throw new ConflictError("This meeting has ended.");
          Object.assign(call, updated);
          hintCall(tx, call);
          return snapshotOf(tx, input.conversationId, state);
        },
        { reconcileRings: false },
      );
    },
    leave(input: ParticipantInput) {
      return withCall(
        input,
        async (tx, call, actorId, state) => {
          await retireEndpoint(
            tx,
            endpointIn(state.endpoints, actorId, input.participantId),
            false,
            call,
          );
          const updated = await reconcileCall(tx, call, state.members);
          return snapshotOf(tx, input.conversationId, updated);
        },
        { reconcileRings: false },
      );
    },
    end(input: { conversationId: string; callId: string }) {
      return withCall(
        input,
        async (tx, call, actorId, state) => {
          if (call.hostActorEntityId !== actorId) throw new AccessDeniedError();
          await tx
            .update(meetingCalls)
            .set({ endedAt: new Date() })
            .where(eq(meetingCalls.id, call.id));
          call.endedAt = new Date();
          hintCall(tx, call, false);
          hintCallMessage(tx, call);
          const updated = await reconcileCall(tx, call, state.members);
          return snapshotOf(tx, input.conversationId, updated);
        },
        { reconcileRings: false },
      );
    },
    remove(input: ParticipantInput) {
      return withCall(
        input,
        async (tx, call, actorId, state) => {
          if (call.hostActorEntityId !== actorId) throw new AccessDeniedError();
          const endpoint = state.endpoints.find((item) => item.id === input.participantId);
          if (!endpoint || endpoint.endedAt || endpoint.actorEntityId === actorId)
            throw new AccessDeniedError();
          await retireEndpoint(tx, endpoint, true, call);
          const updated = await reconcileCall(tx, call, state.members);
          return snapshotOf(tx, input.conversationId, updated);
        },
        { reconcileRings: false },
      );
    },
    close(
      input: ParticipantInput & {
        trackIds: string[];
        connectionId: string;
        direction: MeetingDirection;
      },
    ) {
      return withCall(
        input,
        async (tx, _call, actorId, state) => {
          const endpoint = await mediaEndpointFor(
            tx,
            state.endpoints,
            actorId,
            input.participantId,
          );
          const connection = connectionIn(
            state.connections,
            endpoint.id,
            input.connectionId,
            input.direction,
            true,
          );
          const requested = new Set(input.trackIds);
          const tracks = state.tracks.filter(
            (track) =>
              track.endpointId === endpoint.id &&
              track.connectionId === connection.id &&
              requested.has(track.id) &&
              (input.direction === "duplex" ||
                (input.direction === "send" ? !track.sourceTrackId : !!track.sourceTrackId)),
          );
          if (tracks.length !== requested.size) throw new AccessDeniedError();
          await closeTracks(
            tx,
            tracks.filter((t) => t.state === "active" || t.state === "pending").map((t) => t.id),
          );
        },
        { closedTracks: true },
      );
    },
    reserve(
      ...[
        input,
        operation,
        data,
        requestedDirection,
        qualityTrackIds,
        publicationNames,
        // Withhold new publications until a heartbeat reports them sending.
        awaitMedia = false,
      ]: MediaReservation
    ) {
      return withCall(
        input,
        async (tx, call, actorId, state) => {
          const endpoint = await mediaEndpointFor(
            tx,
            state.endpoints,
            actorId,
            input.participantId,
          );
          let direction = requestedDirection;
          if (operation === "publish") direction = "send";
          else if (operation === "subscribe" || operation === "quality") direction = "receive";
          if (!direction) throw new ValidationError("Specify the media connection direction.");
          const operationId = crypto.randomUUID();
          const operationUntil = new Date(Date.now() + meetingOperationLifetimeMs);
          let connection: Connection;
          if (operation === "connect" || operation === "replace") {
            const existing = state.connections.find(
              (item) =>
                item.endpointId === endpoint.id && item.direction === direction && !item.retiredAt,
            );
            if (existing && operation === "connect") {
              connection = existing;
            } else {
              if (existing) await retireConnection(tx, existing, call, true);
              const [inserted] = await tx
                .insert(meetingConnections)
                .values({
                  organizationId: call.organizationId,
                  endpointId: endpoint.id,
                  direction,
                  operationId,
                  operationUntil,
                })
                .onConflictDoNothing()
                .returning();
              if (!inserted) throw new ConflictError("The media connection changed. Try again.");
              connection = inserted;
            }
          } else {
            connection = connectionIn(
              state.connections,
              endpoint.id,
              input.connectionId,
              direction,
            );
          }
          if (connection.operationId !== operationId) {
            if (connection.operationId)
              throw new ConflictError("A media operation is still in progress.");
            if (connection.needsAnswer !== (operation === "renegotiate"))
              throw new ConflictError("Complete the pending media negotiation first.");
            const [claimed] = await tx
              .update(meetingConnections)
              .set({ operationId, operationUntil })
              .where(
                and(
                  eq(meetingConnections.id, connection.id),
                  isNull(meetingConnections.operationId),
                  isNull(meetingConnections.retiredAt),
                ),
              )
              .returning();
            if (!claimed) throw new ConflictError("A media operation is still in progress.");
          }
          const { endpoints, demands, tracks } = state;
          const live = endpoints.filter((e) => !e.endedAt);
          const allocations: Track[] = [];
          if (operation === "quality" || operation === "close") {
            for (const id of new Set(qualityTrackIds)) {
              const track = tracks.find((track) => track.id === id);
              if (
                !track ||
                track.connectionId !== connection.id ||
                track.endpointId !== endpoint.id
              )
                throw new AccessDeniedError();
              if (operation === "quality" && (!track.sourceTrackId || track.kind !== "video"))
                throw new AccessDeniedError();
              if ((operation === "quality" && track.state !== "active") || !track.mid)
                throw new ConflictError("The subscription changed. Try again.");
              allocations.push(track);
            }
          }
          if (operation === "publish") {
            if (
              new Set(data.tracks.map((t) => t.kind)).size !== data.tracks.length ||
              new Set(data.tracks.map((t) => t.mid)).size !== data.tracks.length
            )
              throw new ValidationError("Duplicate publication kind or mid.");
            const toInsert = data.tracks.map((track) => {
              if (
                connection.direction !== "duplex" &&
                !demanded(live, demands, endpoint.id, track.kind)
              )
                throw new ConflictError("No other participant is ready to receive this source.");
              if (
                tracks.some(
                  (t) =>
                    t.connectionId === connection.id &&
                    !t.sourceTrackId &&
                    t.kind === track.kind &&
                    t.state !== "closed",
                )
              )
                throw new ConflictError("This source is already published or closing.");
              return {
                organizationId: call.organizationId,
                endpointId: endpoint.id,
                connectionId: connection.id,
                kind: track.kind,
                mid: track.mid,
                providerTrackName: publicationNames?.find((item) => item.mid === track.mid)
                  ?.trackName,
                awaitingMedia: awaitMedia,
              };
            });
            if (toInsert.length)
              allocations.push(...(await tx.insert(meetingTracks).values(toInsert).returning()));
          }
          if (operation === "subscribe") {
            const toInsert = [...new Set(data.trackIds)].map((id) => {
              const source = tracks.find((t) => t.id === id && !t.sourceTrackId);
              if (!source || source.endpointId === endpoint.id) throw new AccessDeniedError();
              if (source.state !== "active" || source.awaitingMedia)
                throw new ConflictError(
                  "This publication changed. Refresh the meeting before subscribing.",
                );
              if (
                connection.direction !== "duplex" &&
                !demanded(live, demands, source.endpointId, source.kind, endpoint.id)
              )
                throw new ConflictError(
                  "Receive readiness changed. Refresh demand before subscribing.",
                );
              if (
                tracks.some(
                  (t) =>
                    t.connectionId === connection.id &&
                    t.sourceTrackId === id &&
                    t.state !== "closed",
                )
              )
                throw new ConflictError("This source is already subscribed or closing.");
              return {
                organizationId: call.organizationId,
                endpointId: endpoint.id,
                connectionId: connection.id,
                kind: source.kind,
                sourceTrackId: source.id,
              };
            });
            if (toInsert.length)
              allocations.push(...(await tx.insert(meetingTracks).values(toInsert).returning()));
          }
          const sources = tracks.filter((t) => allocations.some((a) => a.sourceTrackId === t.id));
          const sourceConnectionIds = [...new Set(sources.map((t) => t.connectionId))];
          const missingSessionIds = sourceConnectionIds.filter(
            (id) => !state.connections.find((c) => c.id === id)?.providerSessionId,
          );
          const connections = missingSessionIds.length
            ? [
                ...state.connections,
                ...(await tx
                  .select()
                  .from(meetingConnections)
                  .where(inArray(meetingConnections.id, missingSessionIds))),
              ]
            : state.connections;
          return {
            endpoint,
            operationId,
            connection: { ...connection, sessionId: connection.providerSessionId },
            allowedSending: [
              ...tracks.filter(
                (t) => t.connectionId === connection.id && !t.sourceTrackId && t.state === "active",
              ),
              ...allocations.filter((t) => !t.sourceTrackId),
            ].flatMap((t) => (t.mid ? [{ mid: t.mid, kind: t.kind }] : [])),
            allocations,
            sources: sources.map((t) => ({
              ...t,
              sessionId: connections.find((c) => c.id === t.connectionId)?.providerSessionId,
            })),
          };
        },
        { closedTracks: operation === "close" },
      );
    },
    resolveSession(input: ParticipantInput & { sessionId: string; direction: MeetingDirection }) {
      return withCall(input, async (tx, _call, actorId, state) => {
        const endpoint = await mediaEndpointFor(tx, state.endpoints, actorId, input.participantId);
        const connection = state.connections.find(
          (item) =>
            item.endpointId === endpoint.id &&
            item.direction === input.direction &&
            item.providerSessionId === input.sessionId,
        );
        if (!connection) throw new AccessDeniedError();
        if (connection.retiredAt) throw new ConflictError("This media session retired.");
        return connection;
      });
    },
    resolvePublications(
      input: ParticipantInput,
      requested: { sessionId?: string; trackName: string }[],
    ) {
      return withCall(input, async (tx, _call, actorId, state) => {
        await mediaEndpointFor(tx, state.endpoints, actorId, input.participantId);
        return requested.map((item) => {
          const source = state.tracks.find(
            (track) =>
              !track.sourceTrackId &&
              track.state === "active" &&
              !track.awaitingMedia &&
              track.providerTrackName === item.trackName &&
              state.connections.some(
                (connection) =>
                  connection.id === track.connectionId &&
                  !connection.retiredAt &&
                  connection.providerSessionId === item.sessionId,
              ),
          );
          if (!source) throw new AccessDeniedError();
          return source;
        });
      });
    },
    resolveMids(
      input: ParticipantInput & { connectionId: string; direction: MeetingDirection },
      mids: string[],
    ) {
      return withCall(
        input,
        async (tx, _call, actorId, state) => {
          const endpoint = await mediaEndpointFor(
            tx,
            state.endpoints,
            actorId,
            input.participantId,
          );
          const connection = connectionIn(
            state.connections,
            endpoint.id,
            input.connectionId,
            input.direction,
          );
          return [...new Set(mids)].map((mid) => {
            const matches = state.tracks.filter(
              (track) => track.connectionId === connection.id && track.mid === mid,
            );
            const track = matches.find((track) => track.state !== "closed") ?? matches[0];
            if (!track) throw new AccessDeniedError();
            return track;
          });
        },
        { closedTracks: true },
      );
    },
    async releaseOperation(connectionId: string, operationId: string) {
      await db
        .update(meetingConnections)
        .set({ operationId: null, operationUntil: null })
        .where(
          and(
            eq(meetingConnections.id, connectionId),
            eq(meetingConnections.operationId, operationId),
          ),
        );
    },
    async attachSession(
      connectionId: string,
      operationId: string,
      sessionId: string,
      appId: string,
    ) {
      const connection = await run(async (tx) => {
        const [attached] = await tx
          .update(meetingConnections)
          .set({
            providerSessionId: sessionId,
            cleanupAt: new Date(),
          })
          .where(
            and(
              eq(meetingConnections.id, connectionId),
              eq(meetingConnections.operationId, operationId),
              isNull(meetingConnections.providerSessionId),
            ),
          )
          .returning();
        if (attached) {
          const [endpoint] = await tx
            .select({
              organizationId: meetingEndpoints.actorOrganizationId,
            })
            .from(meetingEndpoints)
            .where(eq(meetingEndpoints.id, attached.endpointId));
          if (!endpoint) throw new ConflictError("The media connection changed.");
          // Drizzle's insert builder also names the defaulted timestamps, which the API cannot insert.
          await tx.execute(sql`INSERT INTO ${meetingUsageSessions} (session_id, app_id, organization_id)
            VALUES (${sessionId}, ${appId}, ${endpoint.organizationId})`);
        }
        return attached;
      });
      if (!connection || connection.retiredAt)
        throw new ConflictError("The media connection changed.");
    },
    finish(
      input: MediaInput,
      operationId: string,
      mids: { id: string; mid: string }[],
      needsAnswer: boolean,
      direction: MeetingDirection = "send",
      /** Complete the negotiation without subscriptions whose publication closed meanwhile. */
      keepNegotiation = false,
    ) {
      return withCall(
        input,
        async (tx, call, actorId, state) => {
          const endpoint = await mediaEndpointFor(
            tx,
            state.endpoints,
            actorId,
            input.participantId,
          );
          state.endpoints = state.endpoints.map((e) => (e.id === endpoint.id ? endpoint : e));
          const connection = connectionIn(
            state.connections,
            endpoint.id,
            input.connectionId,
            direction,
          );
          if (connection.operationId !== operationId)
            throw new ConflictError("The media endpoint changed.");
          const lost = (ids: string[]) => {
            if (
              !keepNegotiation ||
              ids.some((id) => !state.tracks.find((track) => track.id === id)?.sourceTrackId)
            )
              throw new ConflictError("Media demand changed during negotiation.");
            return ids;
          };
          let missing: string[] = [];
          if (mids.length === 1) {
            const track = mids[0]!;
            const [row] = await tx
              .update(meetingTracks)
              .set({ mid: track.mid, state: "active" })
              .where(
                and(
                  eq(meetingTracks.id, track.id),
                  eq(meetingTracks.connectionId, connection.id),
                  eq(meetingTracks.state, "pending"),
                ),
              )
              .returning();
            if (!row) missing = lost([track.id]);
            else {
              state.tracks = state.tracks.map((t) => (t.id === row.id ? row : t));
              if (!row.sourceTrackId) hintCall(tx, call);
            }
          } else if (mids.length > 1) {
            const midCase = sql.join(
              mids.map((track) => sql`WHEN ${track.id}::uuid THEN ${track.mid}`),
              sql` `,
            );
            const rows = await tx
              .update(meetingTracks)
              .set({ mid: sql`CASE ${meetingTracks.id} ${midCase} END`, state: "active" })
              .where(
                and(
                  inArray(
                    meetingTracks.id,
                    mids.map((track) => track.id),
                  ),
                  eq(meetingTracks.connectionId, connection.id),
                  eq(meetingTracks.state, "pending"),
                ),
              )
              .returning();
            if (rows.length !== mids.length)
              missing = lost(
                mids.flatMap((m) => (rows.some((row) => row.id === m.id) ? [] : [m.id])),
              );
            const byId = new Map(rows.map((row) => [row.id, row]));
            state.tracks = state.tracks.map((t) => byId.get(t.id) ?? t);
            if (rows.some((row) => !row.sourceTrackId)) hintCall(tx, call);
          }
          if (missing.length) {
            const midCase = sql.join(
              mids.flatMap((track) =>
                missing.includes(track.id) ? [sql`WHEN ${track.id}::uuid THEN ${track.mid}`] : [],
              ),
              sql` `,
            );
            await tx
              .update(meetingTracks)
              .set({ mid: sql`CASE ${meetingTracks.id} ${midCase} END` })
              .where(
                and(
                  inArray(meetingTracks.id, missing),
                  eq(meetingTracks.connectionId, connection.id),
                  eq(meetingTracks.state, "closing"),
                  isNull(meetingTracks.mid),
                ),
              );
          }
          await tx
            .update(meetingConnections)
            .set({
              operationId: null,
              operationUntil: null,
              needsAnswer,
            })
            .where(eq(meetingConnections.id, connection.id));
          if (!mids.length) return { lost: [] };
          const { tracks } = await reconcileCall(tx, call, state.members, state);
          const inactive = mids.filter(
            (m) => tracks.find((t) => t.id === m.id)?.state !== "active",
          );
          return { lost: inactive.length ? lost(inactive.map((m) => m.id)) : [] };
        },
        { reconcileRings: !mids.length },
      );
    },
    discard(
      input: ParticipantInput & { connectionId: string; direction: MeetingDirection },
      preserveDemand = false,
    ) {
      return withCall(
        input,
        async (tx, call, actorId, state) => {
          const endpoint = await mediaEndpointFor(
            tx,
            state.endpoints,
            actorId,
            input.participantId,
          );
          const connection = connectionIn(
            state.connections,
            endpoint.id,
            input.connectionId,
            input.direction,
            true,
          );
          await retireConnection(tx, connection, call, preserveDemand);
          await reconcileCall(tx, call, state.members);
        },
        { reconcileRings: false },
      );
    },
    async fail(connectionId: string, operationId: string) {
      await run(async (tx) => {
        await claimConnectionCall(tx, connectionId);
        const [connection] = await tx
          .select()
          .from(meetingConnections)
          .where(
            and(
              eq(meetingConnections.id, connectionId),
              eq(meetingConnections.operationId, operationId),
            ),
          );
        if (connection) await retireConnection(tx, connection);
      });
    },
    closure(
      input: ParticipantInput & {
        direction: MeetingDirection;
        connectionId: string;
        trackIds?: string[];
      },
    ) {
      return withCall(input, async (tx, _call, actorId, state) => {
        const endpoint = endpointIn(state.endpoints, actorId, input.participantId);
        const connection = connectionIn(
          state.connections,
          endpoint.id,
          input.connectionId,
          input.direction,
          true,
        );
        const requested = input.trackIds ? new Set(input.trackIds) : undefined;
        const tracks = state.tracks.filter(
          (track) =>
            track.connectionId === connection.id && (!requested || requested.has(track.id)),
        );
        const pending =
          tracks.some((track) => track.state !== "closed") ||
          (!input.trackIds && !!connection.providerSessionId);
        return {
          status: pending ? ("pending" as const) : ("closed" as const),
          retryAfterMs: pending ? 1000 : 0,
          snapshot: await snapshotOf(tx, input.conversationId, state),
        };
      });
    },
  };
}

// Read-only probe. Recheck all state under the call claim before making changes.
async function needsSweep(db: DatabaseExecutor, call: Call) {
  if (!call.conversationId || (call.endsAt && call.endsAt.getTime() <= Date.now())) return true;
  const members = await meetingMembers(db, call.conversationId, { callId: call.id });
  if (!members.some((m) => m.actorId === call.hostActorEntityId)) return true;
  const state = await callState(db, call);
  const live = state.endpoints.filter((e) => !e.endedAt);
  if (!live.length || live.some((e) => endpointExpired(e, members))) return true;
  if (state.connections.some(operationExpired) || tracksToClose(live, state).length) return true;
  return needsRingReconciliation(db, { call, members, endpoints: state.endpoints });
}

export async function* sweepMeetingState(db: DatabaseExecutor) {
  const calls = await db.select().from(meetingCalls).where(isNull(meetingCalls.endedAt));
  const swept = new Set<string>();
  for (const call of calls) {
    try {
      if (!(await needsSweep(db, call))) {
        swept.add(call.id);
        continue;
      }
      yield await commit(db, async (tx) => {
        const current = await claimCall(tx, call);
        if (!current.endedAt) {
          await reconcileCall(tx, current);
          swept.add(call.id);
        }
      });
    } catch (error) {
      if (!(error instanceof ConflictError)) throw error;
    }
  }
  if (await hasAnyPendingMeetingRings(db, swept))
    yield await commit(db, (tx) => reconcileMeetingRings(tx, undefined, undefined, swept));
}

/** Sharing and membership composition call this in the revocation transaction. */
export async function revokeMeetingParticipation(
  db: DatabaseExecutor,
  actorId: string,
  conversationId?: string,
) {
  const calls = await db
    .select()
    .from(meetingCalls)
    .where(
      and(
        isNull(meetingCalls.endedAt),
        conversationId ? eq(meetingCalls.conversationId, conversationId) : undefined,
        inArray(
          meetingCalls.id,
          db
            .select({ id: meetingEndpoints.callId })
            .from(meetingEndpoints)
            .where(
              and(eq(meetingEndpoints.actorEntityId, actorId), isNull(meetingEndpoints.endedAt)),
            ),
        ),
      ),
    );
  for (const call of calls.sort((a, b) => a.id.localeCompare(b.id))) {
    const current = await claimCall(db, call);
    if (current.endedAt) continue;
    const endpoints = await db
      .select()
      .from(meetingEndpoints)
      .where(
        and(
          eq(meetingEndpoints.callId, call.id),
          eq(meetingEndpoints.actorEntityId, actorId),
          isNull(meetingEndpoints.endedAt),
        ),
      );
    for (const endpoint of endpoints) await retireEndpoint(db, endpoint, false, current);
    await reconcileCall(db, current);
  }
}

const turnCleanupPending = sql`${meetingEndpoints.endedAt} IS NOT NULL AND ${meetingEndpoints.turnUsername} IS NOT NULL`;
const mediaCleanupPending = sql`${meetingConnections.providerSessionId} IS NOT NULL AND (${meetingConnections.retiredAt} IS NOT NULL OR EXISTS (SELECT 1 FROM ${meetingTracks} WHERE ${meetingTracks.connectionId} = ${meetingConnections.id} AND ${meetingTracks.state} = 'closing'))`;
const mediaCleanupDue = sql`(${meetingConnections.cleanupAt} IS NULL OR ${meetingConnections.cleanupAt} <= now())`;

/**
 * Whether the periodic sweep or the unscoped cleanup has anything to do, in one read: a live
 * call, a pending ring, or, when the server runs that cleanup, a relay credential or media
 * session to release. Each part reads a partial index.
 */
export async function hasMeetingWork(
  db: DatabaseExecutor,
  cleanup: { turnCleanup: boolean; mediaCleanup: boolean },
) {
  const one = { one: sql`1` };
  const checks = [
    exists(
      db
        .select(one)
        .from(meetingCalls)
        .where(and(isNull(meetingCalls.endedAt), isNull(meetingCalls.scopeThreadId))),
    ),
    exists(
      db
        .select(one)
        .from(meetingCalls)
        .where(and(isNull(meetingCalls.endedAt), isNotNull(meetingCalls.scopeThreadId))),
    ),
    exists(db.select(one).from(meetingRings).where(eq(meetingRings.state, "pending"))),
  ];
  if (cleanup.turnCleanup)
    checks.push(exists(db.select(one).from(meetingEndpoints).where(turnCleanupPending)));
  if (cleanup.mediaCleanup)
    checks.push(
      exists(
        db.select(one).from(meetingConnections).where(and(mediaCleanupPending, mediaCleanupDue)),
      ),
    );
  const [row] = await db.execute<{ work: boolean }>(sql`SELECT ${or(...checks)} AS work`);
  return row!.work;
}

export async function meetingTurnCleanupWork(
  db: DatabaseExecutor,
  scope?: { endpointId?: string; callId?: string },
  limit = 50,
  after?: string,
) {
  return db
    .select({ endpointId: meetingEndpoints.id, username: meetingEndpoints.turnUsername })
    .from(meetingEndpoints)
    .where(
      and(
        turnCleanupPending,
        after ? gt(meetingEndpoints.id, after) : undefined,
        scope?.endpointId ? eq(meetingEndpoints.id, scope.endpointId) : undefined,
        scope?.callId ? eq(meetingEndpoints.callId, scope.callId) : undefined,
      ),
    )
    .orderBy(meetingEndpoints.id)
    .limit(limit);
}

export const finishMeetingTurnCleanup = committedWrite(
  async (db: DatabaseExecutor, endpointId: string, username: string) => {
    await db
      .update(meetingEndpoints)
      .set({ turnUsername: null })
      .where(and(eq(meetingEndpoints.id, endpointId), eq(meetingEndpoints.turnUsername, username)));
  },
);

export async function meetingCleanupWork(
  db: DatabaseExecutor,
  {
    connectionId,
    endpointId,
    callId,
  }: { connectionId?: string; endpointId?: string; callId?: string } = {},
  limit = 50,
) {
  const connections = await db
    .select({ connection: meetingConnections, endpoint: meetingEndpoints })
    .from(meetingConnections)
    .innerJoin(meetingEndpoints, eq(meetingEndpoints.id, meetingConnections.endpointId))
    .where(
      and(
        connectionId ? eq(meetingConnections.id, connectionId) : undefined,
        endpointId ? eq(meetingConnections.endpointId, endpointId) : undefined,
        callId ? eq(meetingEndpoints.callId, callId) : undefined,
        mediaCleanupPending,
        connectionId || endpointId || callId ? undefined : mediaCleanupDue,
      ),
    )
    .orderBy(sql`${meetingConnections.cleanupAt} ASC NULLS FIRST`)
    .limit(limit);
  if (!connections.length) return [];
  const tracks = await db
    .select()
    .from(meetingTracks)
    .where(
      and(
        inArray(
          meetingTracks.connectionId,
          connections.map(({ connection }) => connection.id),
        ),
        ne(meetingTracks.state, "closed"),
      ),
    );
  const byConnection = new Map<string, Track[]>();
  for (const track of tracks) {
    const group = byConnection.get(track.connectionId) ?? [];
    group.push(track);
    byConnection.set(track.connectionId, group);
  }
  return connections.map(({ connection, endpoint }) => ({
    endpoint,
    connection,
    tracks: byConnection.get(connection.id) ?? [],
  }));
}

// Keep operationUntil intact: a late allocation can still appear in a retired session.
// Scoped revocations must still be able to force immediate, idempotent cleanup.
export async function claimRetiredMeetingCleanup(db: DatabaseExecutor, ids: string[]) {
  if (!ids.length) return new Set<string>();
  const claimed = await db
    .update(meetingConnections)
    .set({ cleanupAt: sql`now() + interval '90 seconds'` })
    .where(
      and(
        inArray(meetingConnections.id, ids),
        isNotNull(meetingConnections.retiredAt),
        isNotNull(meetingConnections.providerSessionId),
        mediaCleanupDue,
      ),
    )
    .returning({ id: meetingConnections.id });
  return new Set(claimed.map(({ id }) => id));
}

export async function claimMeetingCleanup(db: DatabaseExecutor, connection: Connection) {
  // Revoked sessions never admit a new allocation. Their forced closes are idempotent.
  if (connection.retiredAt) return { operationId: null };
  const operationId = crypto.randomUUID();
  const [claimed] = await db
    .update(meetingConnections)
    .set({ operationId, operationUntil: new Date(Date.now() + 90_000) })
    .where(
      and(
        eq(meetingConnections.id, connection.id),
        isNull(meetingConnections.operationId),
        isNull(meetingConnections.retiredAt),
        eq(meetingConnections.needsAnswer, false),
      ),
    )
    .returning();
  return claimed ? { operationId } : undefined;
}

export const finishMeetingCleanup = committedWrite(
  async (
    db: DatabaseExecutor,
    connectionId: string,
    closedTrackIds: string[],
    sessionGone: boolean,
    operationId: string | null = null,
  ) => {
    await claimConnectionCall(db, connectionId);
    if (sessionGone) {
      const tracks = await db
        .select()
        .from(meetingTracks)
        .where(eq(meetingTracks.connectionId, connectionId));
      await closeTracks(
        db,
        tracks.map((track) => track.id),
      );
      closedTrackIds = tracks.map((track) => track.id);
    }
    if (closedTrackIds.length)
      await db
        .update(meetingTracks)
        .set({ state: "closed" })
        .where(and(inArray(meetingTracks.id, closedTrackIds), eq(meetingTracks.state, "closing")));
    const updates: Partial<typeof meetingConnections.$inferInsert> = {
      cleanupAt: new Date(Date.now() + 5_000),
    };
    if (sessionGone)
      await db
        .update(meetingUsageSessions)
        .set({ endedAt: new Date() })
        .where(
          and(
            isNull(meetingUsageSessions.endedAt),
            eq(
              meetingUsageSessions.sessionId,
              sql`(SELECT ${meetingConnections.providerSessionId}
            FROM ${meetingConnections} WHERE ${meetingConnections.id} = ${connectionId})`,
            ),
          ),
        );
    if (sessionGone)
      Object.assign(updates, {
        providerSessionId: null,
        retiredAt: new Date(),
        operationId: null,
        operationUntil: null,
        needsAnswer: false,
      });
    await db.update(meetingConnections).set(updates).where(eq(meetingConnections.id, connectionId));
    if (operationId && !sessionGone)
      await db
        .update(meetingConnections)
        .set({ operationId: null, operationUntil: null })
        .where(
          and(
            eq(meetingConnections.id, connectionId),
            eq(meetingConnections.operationId, operationId),
          ),
        );
  },
);
