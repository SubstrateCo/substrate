import { presenceEvent } from "../presence/index.ts";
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
  "access",
  "organization",
  "session",
  "agents",
  "agent-work",
  "profile",
  "interfaces",
]);
export type RealtimeDomain = z.infer<typeof realtimeDomain>;

const messagingScopes = ["messages", "reactions", "read"] as const;
const agentWorkScopes = ["activity"] as const;
export const realtimeScope = z.enum([...messagingScopes, ...agentWorkScopes]);
export type RealtimeScope = z.infer<typeof realtimeScope>;

export const realtimeTaskLimit = 50;
export const recordAspects = [
  "detail",
  "activity",
  "related",
  "discussion",
  "attachments",
] as const;
export type RecordAspect = (typeof recordAspects)[number];
export interface RecordDetail {
  entityType: EntityType;
  entityId: string;
  location: string | null;
  aspects: RecordAspect[];
}

export const realtimeDetail = {
  scope: realtimeScope.optional(),
  messageId: identifier.optional(),
  threadId: identifier.nullable().optional(),
  projectId: identifier.optional(),
  taskIds: z.array(identifier).min(1).max(realtimeTaskLimit).optional(),
  entityType: z.enum(entityTypes).optional(),
  entityId: identifier.optional(),
  location: identifier.nullable().optional(),
  aspects: z.array(z.enum(recordAspects)).min(1).max(recordAspects.length).optional(),
};

interface MessagingDetail {
  scope?: (typeof messagingScopes)[number];
  messageId?: string;
  threadId?: string | null;
}

interface WorkDetail {
  projectId?: string;
  taskIds?: string[];
}

type Audience = { audience: Readonly<RealtimeAudience> };

/**
 * Messaging changes name messages; task changes name work. A reference change names either the
 * message whose references changed, to its conversation, or the referenced work, to its readers.
 */
export type RealtimeHint =
  | (Audience & { domain: "messaging" } & MessagingDetail)
  | (Audience & { domain: "tasks"; scope?: never } & WorkDetail)
  | (Audience & { domain: "context"; scope?: never; messageId?: string } & WorkDetail)
  | (Audience & { domain: "records"; scope?: never } & RecordDetail)
  | (Audience & { domain: "agent-work"; scope?: (typeof agentWorkScopes)[number] })
  | (Audience & {
      domain: Exclude<RealtimeDomain, "messaging" | "tasks" | "context" | "agent-work" | "records">;
      scope?: never;
    });

const changeEvent = z.object({
  version: z.literal(1),
  type: z.literal("change"),
  id: z.uuid(),
  organizationId: identifier.nullable(),
  domain: realtimeDomain,
  conversationId: identifier.optional(),
  ...realtimeDetail,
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
export const realtimeReplay = z.object({
  coveredMs: duration,
  changes: z.array(changeEvent.extend({ ageMs: duration })).max(1_000),
});
export type RealtimeReplay = z.infer<typeof realtimeReplay>;

export const realtimeEvent = z.discriminatedUnion("type", [
  presenceEvent,
  z.object({
    version: z.literal(1),
    type: z.literal("ready"),
    replay: realtimeReplay.optional(),
  }),
  changeEvent,
]);
export type RealtimeEvent = z.infer<typeof realtimeEvent>;

/** A record hint is scoped to the record, never to an app or an assumed project. */
export function recordHint(
  organizationId: string,
  record: { entityId: string; entityType: EntityType; accessEntityId?: string },
  aspects: RecordAspect[],
): Extract<RealtimeHint, { domain: "records" }> {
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
    Partial<Pick<RealtimeMethods, "setPresenceActivity" | "watchPresence">> {
  onEvent(callback: (event: RealtimeUpdate) => void): () => void;
}
