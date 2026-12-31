import { compatibilityPolicySchema } from "../compatibility.ts";
import { messagingLimits } from "../messaging/input.ts";
import { fieldAvailabilityObject } from "../objects/fields.ts";
import { presenceClientMessage, presenceEvent } from "../presence/index.ts";
import { entityTypes, type EntityType } from "../records/registry.ts";
import type { RealtimeMethods } from "./ipc.ts";
import { z } from "zod";

const identifier = z.string().min(1).max(200);

export const realtimeKeys = {
  organization: (organizationId: string) => ["organization", organizationId] as const,
  conversation: (conversationId: string) => ["conversation", conversationId] as const,
  actor: (organizationId: string, actorEntityId: string) =>
    ["actor", organizationId, actorEntityId] as const,
  user: (userId: string) => ["user", userId] as const,
  entity: (organizationId: string, entityId: string) =>
    ["entity", organizationId, entityId] as const,
};

export const realtimeAudience = z.union([
  z.tuple([z.literal("organization"), identifier]),
  z.tuple([z.literal("conversation"), identifier]),
  z.tuple([z.literal("actor"), identifier, identifier]),
  z.tuple([z.literal("user"), identifier]),
  z.tuple([z.literal("entity"), identifier, identifier]),
]);
export type RealtimeAudience = z.infer<typeof realtimeAudience>;

export const realtimeDomain = z.enum([
  "messaging",
  "meetings",
  "tasks",
  "context",
  "records",
  "notifications",
  "notification-preferences",
  "presence-preferences",
  "record-sidebar",
  "inbox-zero",
  "access",
  "organization",
  "session",
  "agents",
  "agent-work",
  "profile",
  /**
   * What needs a person may have changed in `workOrganizationId`. Sent to the person, so every
   * workspace they have open refreshes the account's attention.
   */
  "attention",
]);
export type RealtimeDomain = z.infer<typeof realtimeDomain>;

/**
 * `members`: a conversation's membership changed, as seen by the workspace's conversation lists.
 * `edits`: a message was edited or deleted; a deleted root takes its replies with it.
 * `settles`: a root was settled or reopened.
 * `sidebar`: the person's own sidebar changed: a section, or where a conversation sits or hides.
 * `removed`: the named conversation was deleted; its readers drop what they show of it.
 * `agent-presence`: an agent started, paused, resumed or ended work in the named conversation.
 * Only the conversation's agent-work read shows it; no message, unread count or list changed.
 */
const messagingScopes = [
  "messages",
  "reactions",
  "read",
  "members",
  "edits",
  "settles",
  "sidebar",
  "removed",
  "agent-presence",
] as const;
/**
 * `activity`: only a turn's activity text or sources changed. `host`: the agent's home host caused
 * the change through its own call, so that host already knows it; every other reader treats it like
 * a change without scope; it changes only what shows turns and status, never what needs the owner.
 * `host-attention`: like `host`, and it can change what needs the owner or a routine or
 * subscription (a turn's end, a question, a proposal, a routine run, a subscription's firing).
 * `devices`: one of the owner's desktops came online or went offline, which changes agent status
 * and the agents list; no host acts on it.
 */
const agentWorkScopes = ["activity", "host", "host-attention", "devices"] as const;
/**
 * `call`: only the people or media of a live call changed: who is in it, their tracks or what they
 * receive. Only views of someone in the call show that; a call that starts or ends has no scope.
 */
const meetingScopes = ["call"] as const;
/**
 * `invitations`: a workspace invitation was sent, changed or ended. Only the workspace's admins,
 * who see its invitations, and the invited person hear it; nobody's membership changed.
 */
const organizationScopes = ["invitations", "feature-flags", "labels"] as const;
const realtimeScope = z.enum([
  ...messagingScopes,
  ...agentWorkScopes,
  ...meetingScopes,
  ...organizationScopes,
]);
export type RealtimeScope = z.infer<typeof realtimeScope>;

export const realtimeTaskLimit = 50;
/** A task status changed without changing its content, location, or archive membership. */
export const taskChangeAspects = ["status"] as const;
export type TaskChangeAspect = (typeof taskChangeAspects)[number];
export const recordAspects = [
  "detail",
  "activity",
  "related",
  "discussion",
  "attachments",
  /** A table's row cells changed without changing the table itself. */
  "rows",
  /** A table gained or lost rows, which changes its row count. */
  "count",
] as const;
export type RecordAspect = (typeof recordAspects)[number];
export interface RecordDetail {
  entityType: EntityType;
  entityId: string;
  location: string | null;
  aspects: RecordAspect[];
  /** Only present when existing rows changed without additions or removals. */
  rowIds?: string[];
}

export const realtimeDetail = {
  /** The conversation of the change; a read sent to the reader names it too. */
  conversationId: identifier.optional(),
  scope: realtimeScope.optional(),
  messageId: identifier.optional(),
  threadId: identifier.nullable().optional(),
  /** A reaction change: who toggled which emoji, so the toggling client can skip its echo. */
  actorId: identifier.optional(),
  emoji: z.string().min(1).max(messagingLimits.emoji).optional(),
  projectId: identifier.optional(),
  availabilityObject: fieldAvailabilityObject.optional(),
  taskIds: z.array(identifier).min(1).max(realtimeTaskLimit).optional(),
  rowIds: z.array(identifier).min(1).max(realtimeTaskLimit).optional(),
  taskAspects: z.array(z.enum(taskChangeAspects)).min(1).max(taskChangeAspects.length).optional(),
  entityType: z.enum(entityTypes).optional(),
  entityId: identifier.optional(),
  location: identifier.nullable().optional(),
  aspects: z.array(z.enum(recordAspects)).min(1).max(recordAspects.length).optional(),
  /** The workspace of an agent-work or attention change sent to a person, who may have several. */
  workOrganizationId: identifier.optional(),
};

interface MessagingDetail {
  /** A read sent to the reader names the conversation whose position moved. */
  conversationId?: string;
  scope?: (typeof messagingScopes)[number];
  messageId?: string;
  threadId?: string | null;
  /** `reactions`: the actor that toggled `emoji`. */
  actorId?: string;
  emoji?: string;
}

interface WorkDetail {
  projectId?: string;
  taskIds?: string[];
}

type Audience = { audience: Readonly<RealtimeAudience> };

/** Messaging changes name messages. */
export type MessagingHint = Audience & { domain: "messaging" } & MessagingDetail;
/** Task changes name work. */
export type TaskHint = Audience & {
  domain: "tasks";
  scope?: never;
  taskAspects?: TaskChangeAspect[];
} & WorkDetail;
/**
 * A reference change names either the message whose references changed, to its conversation,
 * or the referenced work, to its readers.
 */
export type ContextHint = Audience & {
  domain: "context";
  scope?: never;
  messageId?: string;
} & WorkDetail;
export type RecordDetailHint = Audience & { domain: "records"; scope?: never } & RecordDetail;
export type RecordAvailabilityHint = Audience & {
  domain: "records";
  scope?: never;
  availabilityObject: z.infer<typeof fieldAvailabilityObject>;
  entityId?: never;
  aspects?: never;
  projectId?: string;
};
export type AgentWorkHint = Audience & {
  domain: "agent-work";
  scope?: (typeof agentWorkScopes)[number];
  workOrganizationId?: string;
};
export type MeetingHint = Audience & { domain: "meetings"; scope?: (typeof meetingScopes)[number] };
export type AttentionHint = Audience & {
  domain: "attention";
  scope?: never;
  workOrganizationId: string;
};
/**
 * `read`: the person read notifications; nothing arrived. A read of one conversation's
 * notifications names it.
 */
export type NotificationHint = Audience & {
  domain: "notifications";
  scope?: "read";
  conversationId?: string;
};
export type OrganizationHint = Audience & {
  domain: "organization";
  scope?: (typeof organizationScopes)[number];
};
export type RemainingDomainHint = Audience & {
  domain: Exclude<
    RealtimeDomain,
    | "messaging"
    | "tasks"
    | "context"
    | "agent-work"
    | "records"
    | "meetings"
    | "attention"
    | "notifications"
    | "organization"
  >;
  scope?: never;
};

export type RealtimeHint =
  | MessagingHint
  | TaskHint
  | ContextHint
  | RecordDetailHint
  | RecordAvailabilityHint
  | AgentWorkHint
  | MeetingHint
  | AttentionHint
  | NotificationHint
  | OrganizationHint
  | RemainingDomainHint;

export type RealtimeHintTarget = Pick<RealtimeHint, "domain" | "audience">;

/**
 * Where a connection's delivery stands, as `<stream>:<sequence>`: every change up to the sequence
 * is sent or not for the connection. A client that reconnects sends the last one it received as
 * `resume`, and the server replays what came after it when its history still holds all of it.
 */
export const realtimeCursor = z
  .string()
  .max(100)
  .regex(/^[0-9a-f-]{36}\.\d{1,9}:\d{1,15}$/);

const changeEvent = z.object({
  version: z.literal(1),
  type: z.literal("change"),
  id: z.uuid(),
  organizationId: identifier.nullable(),
  domain: realtimeDomain,
  ...realtimeDetail,
  cursor: realtimeCursor.optional(),
});

const duration = z.number().int().min(0);

/**
 * What the server delivered before `ready`, so reads sent before it need not be repeated. Every
 * change that committed less than `coveredMs` before the server sent `ready` is either in
 * `changes` or arrives after `ready`. `ageMs` is how long before `ready` the server received each
 * change. Both are durations on the server's clock, so the client compares them only with its
 * own clock: a read it sent at or after `receivedReady - ageMs` already shows that change. Clients
 * that predate the field ignore it.
 */
const realtimeReplay = z.object({
  coveredMs: duration,
  changes: z.array(changeEvent.extend({ ageMs: duration })).max(1_000),
});
export type RealtimeReplay = z.infer<typeof realtimeReplay>;

/**
 * How often the server sends `heartbeat` on each ready connection. Browsers cannot see WebSocket
 * pings, so a client notices a silent, half-open socket only through this message.
 */
export const realtimeHeartbeatMs = 15_000;
/**
 * A connection that received nothing for this long is not live. The server's 10 s tick can stretch
 * the heartbeat interval to 20 s, so this is about 2.5 intervals.
 */
export const realtimeSilenceMs = 50_000;

const readyEvent = z.object({
  version: z.literal(1),
  type: z.literal("ready"),
  compatibility: compatibilityPolicySchema.optional(),
  replay: realtimeReplay.optional(),
  cursor: realtimeCursor.optional(),
  /**
   * The connection resumed from the client's `resume` cursor: `replay` holds every change after it
   * that the person may receive, so the client missed nothing else.
   */
  resumed: z.literal(true).optional(),
});
/** The most timelines and threads one connection views at once: a conversation and its thread. */
export const realtimeViewLimit = 4;
/** A timeline, or a thread when `threadId` names its root, that a connection shows in front. */
const realtimeView = z.object({ conversationId: z.uuid(), threadId: z.uuid().optional() }).strict();
export type RealtimeView = z.infer<typeof realtimeView>;
/**
 * Everything the connection views now; an empty list ends every view. The server keeps each
 * viewing lease that a read started alive while the connection answers its heartbeat, and ends
 * the leases of views that go, and of every view when the connection closes.
 */
export const realtimeViewingMessage = z
  .object({
    type: z.literal("viewing"),
    views: z.array(realtimeView).max(realtimeViewLimit),
  })
  .strict();
/** Everything a client sends over the socket. */
export const realtimeClientMessage = z.discriminatedUnion("type", [
  ...presenceClientMessage.options,
  realtimeViewingMessage,
]);
export type RealtimeClientMessage = z.infer<typeof realtimeClientMessage>;

export const realtimeEvent = z.discriminatedUnion("type", [presenceEvent, readyEvent, changeEvent]);
export type RealtimeEvent = z.infer<typeof realtimeEvent>;
/** Everything the server sends: the events, and the heartbeat that only the connection reads. */
export const realtimeMessage = z.discriminatedUnion("type", [
  presenceEvent,
  readyEvent,
  changeEvent,
  z.object({
    version: z.literal(1),
    type: z.literal("heartbeat"),
    compatibility: compatibilityPolicySchema.optional(),
    cursor: realtimeCursor.optional(),
  }),
]);
export type RealtimeMessage = z.infer<typeof realtimeMessage>;

/** Tells a person that what needs them in `organizationId` may have changed. */
export function attentionHint(userId: string, organizationId: string): AttentionHint {
  return {
    audience: realtimeKeys.user(userId),
    domain: "attention",
    workOrganizationId: organizationId,
  };
}

/** A record hint is scoped to the record, never to an app or an assumed project. */
export function recordHint(
  organizationId: string,
  record: { entityId: string; entityType: EntityType; accessEntityId?: string },
  aspects: RecordAspect[],
): RecordDetailHint {
  return {
    audience: realtimeKeys.entity(organizationId, record.entityId),
    domain: "records",
    entityId: record.entityId,
    entityType: record.entityType,
    location:
      record.accessEntityId && record.accessEntityId !== record.entityId
        ? record.accessEntityId
        : null,
    aspects,
  };
}
export type RealtimeStatus = "connecting" | "connected" | "disconnected" | "forbidden";
export type RealtimeUpdate = RealtimeEvent | { type: "status"; status: RealtimeStatus };

export const realtimeEventChannel = "substrate:realtime:event";
export interface RealtimeAPI
  extends
    Pick<RealtimeMethods, "connect" | "disconnect">,
    Partial<Pick<RealtimeMethods, "setPresenceActivity" | "watchPresence" | "setViewing">> {
  onEvent(callback: (event: RealtimeUpdate) => void): () => void;
}
