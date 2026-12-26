import { activeActorCondition } from "../../../../core/actors/access";
import { actors } from "../../../../core/actors/schema";
import { harnessAgent, userAgents } from "../../../../core/actors/user-agents.schema";
import { user } from "../../../../core/authentication/schema";
import type { DatabaseExecutor } from "../../../../core/executor";
import { messageReferences } from "../../../../core/text/references";
import { threadAgentParticipant, visibleConversations } from "../../../messaging/access";
import {
  messagingConversations,
  messagingMessages,
  messagingParticipants,
} from "../../../messaging/schema";
import { agentRequests } from "../../requests/requests.schema";
import { agentTurns } from "../../turns/turns.schema";
import { step, type WorkFailure } from "../../workflow";
import type { AdmissionAgent, MessageTrigger } from "../admission";
import { delegationOrigin } from "../collaboration";
import { acknowledgment, continuationIntent, recentAssignment, shortAddress } from "./focus";
import { fragmentPattern, hasPendingFragmentWindowSql } from "./fragments";
import { and, eq, exists, inArray, isNotNull, isNull, ne, or, sql, type SQL } from "drizzle-orm";
import { DateTime, Effect } from "effect";

export type DelegationOrigin = NonNullable<Awaited<ReturnType<typeof delegationOrigin>>>;

export type RoutedMessage = MessageTrigger & {
  /** Only admit same-owner explicitly mentioned agents (used alongside deferred colleague decisions). */
  ownerMentionOnly?: boolean;
  /** Verified direct target loaded in the same transaction as admission (skips re-querying participants). */
  resolvedAgent?: AdmissionAgent;
  resolvedPeer?: DelegationOrigin;
};

export interface ThreadAgent {
  actorId: string;
  userAgentId: string;
  ownerUserId: string;
  ownerName: string;
  available: boolean;
  name: string;
}

export type ThreadAddressResult =
  | { kind: "ambient" | "blocked" }
  | {
      kind: "direct";
      agent: ThreadAgent;
      inferred?: true;
      continuation?: true;
    }
  | {
      kind: "decide";
      agents: ThreadAgent[];
      assigned?: string[];
      origin?: DelegationOrigin;
    };

export interface ParsedAddressBody {
  fullText: string;
  text: string;
  mentions: ReadonlySet<string>;
  mentionsPerson: boolean;
}

const maxCandidates = 32;

const agentAvailableSql = and(
  eq(userAgents.proactiveEnabled, true),
  isNotNull(userAgents.homeDeviceId),
);

/** A reference in quoted history or a code example is not an instruction. */
export function addressedText(body: string) {
  let fence: string | undefined;
  return body
    .split("\n")
    .flatMap((line) => {
      const text = line.trimStart();
      const marker = /^(`{3,}|~{3,})/.exec(text)?.[0];
      if (fence) {
        if (marker?.startsWith(fence) && !text.slice(marker.length).trim()) fence = undefined;
        return [];
      }
      if (marker) {
        fence = marker;
        return [];
      }
      if (text.startsWith(">")) return [];
      return [line.replace(/(`+).*?\1/g, " ")];
    })
    .join("\n")
    .trim();
}

export function parseAddressedBody(body: string): ParsedAddressBody {
  const fullText = addressedText(body);
  const refs = messageReferences(fullText);
  const mentions = new Set<string>();
  let mentionsPerson = false;
  for (const ref of refs) {
    if (ref.kind === "agent") mentions.add(ref.id);
    else if (ref.kind === "person") mentionsPerson = true;
  }
  return { fullText, text: fullText.slice(0, 1024), mentions, mentionsPerson };
}

export function mentionedAgents(body: string): Set<string> {
  return new Set(parseAddressedBody(body).mentions);
}

export function mentionsPerson(body: string) {
  return parseAddressedBody(body).mentionsPerson;
}

export function namesAgent(text: string, name: string) {
  const literal = name.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return (
    !!literal && new RegExp(`(?<![\\p{L}\\p{N}_])${literal}(?![\\p{L}\\p{N}_])`, "iu").test(text)
  );
}

function explicitTargetFilter(
  db: DatabaseExecutor,
  message: MessageTrigger["message"],
  mentions: ReadonlySet<string>,
) {
  if (mentions.size) return inArray(actors.entityId, [...mentions]);
  if (!message.replyToMessageId) return undefined;
  return inArray(
    actors.entityId,
    db
      .select({ id: messagingMessages.authorActorEntityId })
      .from(messagingMessages)
      .where(
        and(
          eq(messagingMessages.id, message.replyToMessageId),
          eq(messagingMessages.conversationId, message.conversationId),
          isNull(messagingMessages.deletedAt),
        ),
      ),
  );
}

function colleagueFilter(owner: string, target: SQL | undefined) {
  return and(ne(userAgents.userId, owner), agentAvailableSql, target);
}

function threadAgents(
  db: DatabaseExecutor,
  { message, organizationId }: MessageTrigger,
  userId: string,
  match: SQL | undefined,
) {
  return db
    .select({
      actorId: actors.entityId,
      userAgentId: userAgents.id,
      ownerUserId: userAgents.userId,
      ownerName: user.name,
      available: sql<boolean>`(${userAgents.proactiveEnabled} and ${userAgents.homeDeviceId} is not null)`,
      name: userAgents.name,
    })
    .from(messagingParticipants)
    .innerJoin(actors, eq(actors.entityId, messagingParticipants.actorEntityId))
    .innerJoin(userAgents, and(eq(userAgents.id, actors.userAgentId), harnessAgent))
    .innerJoin(user, eq(user.id, userAgents.userId))
    .innerJoin(
      messagingConversations,
      eq(messagingConversations.id, messagingParticipants.conversationId),
    )
    .where(
      and(
        threadAgentParticipant(message),
        activeActorCondition(actors),
        visibleConversations(db, { organizationId, userId: userAgents.userId }),
        match,
        eq(actors.organizationId, organizationId),
        eq(userAgents.enabled, true),
        isNull(userAgents.deletedAt),
        visibleConversations(db, { organizationId, userId }),
      ),
    )
    .orderBy(actors.entityId);
}

/** Stage 1: Resolve agent-authored messages via live delegation origin and prior speakers. */
const resolveAgentAuthorAddress = Effect.fn("resolveAgentAuthorAddress")(function* (
  db: DatabaseExecutor,
  trigger: MessageTrigger,
  actorEntityId: string,
  target: SQL | undefined,
  collecting: boolean,
): Effect.fn.Return<ThreadAddressResult | undefined, WorkFailure> {
  const { message, organizationId } = trigger;
  if (!message.originTurnId) return;
  const threadId = message.threadId ?? message.id;
  const now = yield* DateTime.nowAsDate;
  const origin = yield* step(() =>
    delegationOrigin(
      db,
      organizationId,
      actorEntityId,
      message.originTurnId,
      now,
      collecting ? "publish" : "decision",
      message.requestId,
    ),
  );
  if (!origin) return;
  // Same-owner inference is limited to an established collaboration.
  const speakers = db
    .select({ id: agentTurns.agentActorEntityId })
    .from(messagingMessages)
    .innerJoin(agentTurns, eq(agentTurns.id, messagingMessages.originTurnId))
    .where(
      and(
        eq(messagingMessages.conversationId, message.conversationId),
        or(eq(messagingMessages.threadId, threadId), eq(messagingMessages.id, threadId)),
        isNull(messagingMessages.deletedAt),
        eq(agentTurns.agentActorEntityId, messagingMessages.authorActorEntityId),
        eq(agentTurns.collaborationRootTurnId, origin.rootId),
        sql`(${messagingMessages.createdAt}, ${messagingMessages.id}) <
            (select created_at, id from ${messagingMessages} where id=${message.id})`,
      ),
    );
  const agents = yield* step(() =>
    threadAgents(
      db,
      trigger,
      origin.ownerUserId,
      and(
        ne(actors.entityId, actorEntityId),
        or(
          !target && !origin.approvedOnly
            ? and(
                eq(userAgents.userId, origin.ownerUserId),
                inArray(actors.entityId, speakers),
                message.requestId
                  ? sql`not exists (select 1 from ${agentRequests} approval
                where approval.id=${message.requestId} and approval.turn_id=${message.originTurnId}
                  and approval.kind='proposal')`
                  : undefined,
              )
            : undefined,
          !origin.held ? colleagueFilter(origin.ownerUserId, target) : sql`false`,
        ),
        sql`exists (select 1 from ${messagingParticipants} sender
        where sender.conversation_id=${message.conversationId}
          and sender.actor_entity_id=${actorEntityId} and sender.left_at is null)`,
      ),
    ).limit(maxCandidates + 1),
  );
  if (!agents.length || agents.length > maxCandidates || !agents.some((agent) => agent.available))
    return;
  return { kind: "decide", agents, origin };
});

/** Stage 2: Resolve explicit human mentions or direct replies targeting colleague agents. */
const resolveExplicitHumanTarget = Effect.fn("resolveExplicitHumanTarget")(function* (
  db: DatabaseExecutor,
  trigger: MessageTrigger,
  userId: string,
  target: SQL,
): Effect.fn.Return<ThreadAddressResult | undefined, WorkFailure> {
  const agents = yield* step(() =>
    threadAgents(db, trigger, userId, colleagueFilter(userId, target)).limit(maxCandidates + 1),
  );
  if (!agents.length || agents.length > maxCandidates) return;
  return { kind: "decide", agents };
});

interface ThreadAuthorRow {
  id: string;
  userId: string | null;
  owner: string | null;
  kind: (typeof userAgents.$inferSelect)["kind"] | null;
  organizationId: string;
  pendingFragment: boolean;
  present: boolean;
  hasAgentMember: boolean;
}

/** Pure rule chain selecting the routing outcome for an unmentioned human message in a thread. */
function selectHumanThreadAddress(input: {
  authorUserId: string;
  text: string;
  addressedBody: string;
  personMention: boolean;
  shared: boolean;
  authors: readonly ThreadAuthorRow[];
  presentAgentAuthorIds: readonly string[];
  recent: readonly { actor: string; answered: boolean }[];
  assigned: string[];
  members: readonly ThreadAgent[];
}): ThreadAddressResult | undefined {
  const {
    authorUserId,
    text,
    addressedBody,
    personMention,
    shared,
    authors,
    presentAgentAuthorIds: ids,
    recent,
    assigned,
    members,
  } = input;
  const intent = continuationIntent(addressedBody);
  const alias = shortAddress(text);
  const includeAssignment = ids.length > 0 || intent === "supplement" || assigned.length > 1;
  const namedIds = new Set(
    members.filter((agent) => namesAgent(text, agent.name)).map((agent) => agent.actorId),
  );
  const eligible = members.filter(
    (agent) =>
      agent.ownerUserId !== authorUserId ||
      ids.includes(agent.actorId) ||
      (includeAssignment && assigned.includes(agent.actorId)) ||
      namedIds.has(agent.actorId),
  );
  if (eligible.length > maxCandidates) return { kind: "blocked" };

  const aliases = alias
    ? eligible.filter((agent) => agent.name.toLowerCase().split(/\s+/).includes(alias))
    : [];
  const named = eligible.filter((agent) => namedIds.has(agent.actorId));

  // Rule 1: Unique short-name direct address to the sender's own proactive agent.
  const uniqueAlias = !shared && !named.length && aliases.length === 1 ? aliases[0] : undefined;
  const ownAlias = uniqueAlias?.ownerUserId === authorUserId ? uniqueAlias : undefined;
  if (!personMention && ownAlias?.available)
    return { kind: "direct", agent: ownAlias, inferred: true };

  // Rule 2: Clear continuation of an active single-agent exchange with the sender's own agent.
  const focus = eligible.find((agent) => agent.actorId === assigned[0]);
  const available = assigned.length === 1 && focus?.available;
  const continuation = intent === "supplement" || (recent[0]?.answered && intent === "follow-up");
  const redirect = [...named, ...aliases].some((agent) => agent !== focus);
  const solo = ids.length === 1 && ids[0] === focus?.actorId && !shared;
  const useFocus = continuation && !redirect && !solo;
  if (!personMention && available && useFocus)
    return { kind: "direct", agent: focus, inferred: true, continuation: true };

  if (!eligible.length && !ids.length) return;

  // Rule 3: Sole own-agent participant vs ambiguous/shared thread requiring classifier decision.
  const own = eligible.filter((agent) => agent.ownerUserId === authorUserId);
  const soleParticipant =
    ids.length === 1 &&
    own.length === 1 &&
    ![...named, ...aliases].some((agent) => agent.ownerUserId !== authorUserId) &&
    !authors.some((row) => row.owner && !row.present);
  const decide = personMention || shared || !soleParticipant;
  const unavailable = decide && !eligible.some((agent) => agent.available);
  if (ids.some((id) => !eligible.some((agent) => agent.actorId === id)) || unavailable)
    return { kind: "blocked" };
  return decide
    ? { kind: "decide", assigned, agents: eligible }
    : { kind: "direct", agent: own[0]! };
}

/** Stage 3: Load thread authors/focus/candidates and apply the pure human thread rule chain. */
const resolveHumanThreadAddress = Effect.fn("resolveHumanThreadAddress")(function* (
  db: DatabaseExecutor,
  trigger: MessageTrigger,
  userId: string,
  parsed: ParsedAddressBody,
  collecting: boolean,
): Effect.fn.Return<ThreadAddressResult | undefined, WorkFailure> {
  const { message, organizationId } = trigger;
  const threadId = message.threadId ?? message.id;
  // Count all authors before eligibility checks. A departed participant must never
  // turn a shared conversation into a direct instruction to the last agent left.
  const authors: ThreadAuthorRow[] = !message.threadId
    ? []
    : yield* step(() =>
        db
          .selectDistinct({
            id: actors.entityId,
            userId: actors.userId,
            owner: userAgents.userId,
            kind: userAgents.kind,
            organizationId: actors.organizationId,
            pendingFragment: collecting
              ? hasPendingFragmentWindowSql(actors.userId, userId, message)
              : sql<boolean>`false`,
            present: sql<boolean>`${exists(
              db
                .select({ id: messagingParticipants.actorEntityId })
                .from(messagingParticipants)
                .where(
                  and(
                    eq(messagingParticipants.actorEntityId, actors.entityId),
                    threadAgentParticipant(message),
                  ),
                ),
            )}`,
            hasAgentMember: sql<boolean>`exists (
              select 1 from ${messagingParticipants} p
              where p.conversation_id=${message.conversationId} and p.actor_type='agent'
            )`,
          })
          .from(messagingMessages)
          .innerJoin(actors, eq(actors.entityId, messagingMessages.authorActorEntityId))
          .leftJoin(userAgents, eq(userAgents.id, actors.userAgentId))
          .where(
            and(
              eq(messagingMessages.conversationId, message.conversationId),
              sql`(${messagingMessages.createdAt}, ${messagingMessages.id}) <=
                (select current_reply.created_at, current_reply.id from ${messagingMessages} current_reply
                 where current_reply.id = ${message.id})`,
              or(eq(messagingMessages.id, threadId), eq(messagingMessages.threadId, threadId)),
            ),
          ),
      );
  if (message.threadId && !authors[0]?.hasAgentMember && !authors.some((row) => row.owner))
    return { kind: "ambient" };
  if (authors.some((row) => row.organizationId !== organizationId)) return;
  const shared = authors.some((row) => (row.userId ?? row.owner) !== userId);
  const presentAgentAuthorIds = authors.flatMap((row) =>
    row.kind === "harness" && row.present ? [row.id] : [],
  );
  if (collecting && authors[0]?.pendingFragment && fragmentPattern.test(message.body))
    return { kind: "decide", agents: [] };
  // Do not truncate the candidate list or let an oversized decision fall through to follows.
  if (presentAgentAuthorIds.length > maxCandidates) return { kind: "blocked" };

  const recent = message.threadId ? yield* step(() => recentAssignment(db, trigger, userId)) : [];
  const assigned = recent.map((entry) => entry.actor);
  const members = yield* step(() =>
    threadAgents(
      db,
      trigger,
      userId,
      or(
        colleagueFilter(userId, undefined),
        inArray(actors.entityId, [...presentAgentAuthorIds, ...assigned]),
        sql`strpos(lower(${parsed.text}), lower(${userAgents.name})) > 0`,
      ),
    ),
  );
  return selectHumanThreadAddress({
    authorUserId: userId,
    text: parsed.text,
    addressedBody: parsed.fullText,
    personMention: parsed.mentionsPerson,
    shared,
    authors,
    presentAgentAuthorIds,
    recent,
    assigned,
    members,
  });
});

export const threadAddressEffect = Effect.fn("threadAddressEffect")(function* (
  db: DatabaseExecutor,
  trigger: MessageTrigger,
  collecting: boolean,
  parsed: ParsedAddressBody,
): Effect.fn.Return<ThreadAddressResult | undefined, WorkFailure> {
  const { message, author, conversationKind } = trigger;
  if (conversationKind !== "channel" && conversationKind !== "group") return;
  if (!parsed.text) return;

  const target = explicitTargetFilter(db, message, parsed.mentions);
  const ordinaryReply = Boolean(message.threadId && !target);
  if (author.kind === "human" && ordinaryReply && acknowledgment(parsed.text))
    return { kind: "ambient" };

  if (author.kind === "agent")
    return yield* resolveAgentAuthorAddress(db, trigger, author.actorEntityId, target, collecting);
  if (target) return yield* resolveExplicitHumanTarget(db, trigger, author.userId, target);

  return yield* resolveHumanThreadAddress(db, trigger, author.userId, parsed, collecting);
});
