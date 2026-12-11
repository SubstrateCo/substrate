import type { MeetingConversationKind } from "../meetings/meetings.ts";
import { organizationId } from "../workspace.ts";
import { z } from "zod";

export const presenceWatchLimit = 100;
const presenceActivity = z.enum(["active", "away"]);
export const presenceState = z.enum(["active", "away", "offline"]);
const presenceMode = z.enum(["automatic", "away", "offline"]);
const presencePreferences = z
  .object({
    mode: presenceMode,
    expiresAt: z.iso.datetime({ offset: true }).nullable(),
    sharing: z.boolean(),
    partnerSharing: z.boolean(),
  })
  .strict();
export const defaultPresencePreferences: PresencePreferences = {
  mode: "automatic",
  expiresAt: null,
  sharing: true,
  partnerSharing: true,
};
export const presenceWorkspace = z
  .object({
    organizationId: organizationId.optional(),
  })
  .strict();
export const updatePresencePreferences = presenceWorkspace
  .extend(presencePreferences.partial().shape)
  .strict();
export const presenceClientMessage = z.discriminatedUnion("type", [
  z.object({ type: z.literal("presence.activity"), activity: presenceActivity }).strict(),
  z
    .object({
      type: z.literal("presence.watch"),
      actorIds: z.array(z.uuid()).max(presenceWatchLimit),
      /** Resend every watched state. Without it, the server sends only what the client lacks. */
      refresh: z.literal(true).optional(),
    })
    .strict(),
]);
export const presenceEvent = z
  .object({
    version: z.literal(1),
    type: z.literal("presence"),
    organizationId,
    entries: z.array(z.tuple([z.uuid(), presenceState])).max(presenceWatchLimit),
    /** The actors of `entries` who are in a call. Every other actor in `entries` is not. */
    calls: z.array(z.uuid()).max(presenceWatchLimit).optional(),
  })
  .strict();
export const presenceCallInput = presenceWorkspace.extend({ actorId: z.uuid() }).strict();
/**
 * Where a person's call is. `call` is null when the viewer cannot join it: they see only that the
 * person is in a call, never which conversation.
 */
export type PresenceCall =
  | { inCall: false }
  | {
      inCall: true;
      call: null | {
        conversationId: string;
        callId: string;
        threadId: string | null;
        kind: MeetingConversationKind;
        /** The channel's name. Direct messages and groups have none. */
        name: string | null;
        private: boolean;
        /** The other people in the call, without the person asked about. */
        participants: string[];
      };
    };
export type PresenceActivity = z.infer<typeof presenceActivity>;
export type PresenceState = z.infer<typeof presenceState>;
export type PresenceMode = z.infer<typeof presenceMode>;
export type PresencePreferences = z.infer<typeof presencePreferences>;
export type PresenceClientMessage = z.infer<typeof presenceClientMessage>;
export type PresenceEvent = z.infer<typeof presenceEvent>;
export type UpdatePresencePreferences = z.infer<typeof updatePresencePreferences>;
