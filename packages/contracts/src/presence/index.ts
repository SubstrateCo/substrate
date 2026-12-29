import { utcTimestamp } from "../timestamps.ts";
import { organizationId } from "../workspace.ts";
import { z } from "zod";

export const presenceWatchLimit = 100;
export const presenceReconnectGraceMs = 5_000;
const presenceActivity = z.enum(["active", "away"]);
export const presenceState = z.enum(["active", "away", "offline"]);
const presenceMode = z.enum(["automatic", "away", "offline"]);
const presencePreferences = z.strictObject({
  mode: presenceMode,
  expiresAt: utcTimestamp.nullable(),
  sharing: z.boolean(),
  partnerSharing: z.boolean(),
});
export const defaultPresencePreferences: PresencePreferences = {
  mode: "automatic",
  expiresAt: null,
  sharing: true,
  partnerSharing: true,
};
export const presenceWorkspace = z.strictObject({
  organizationId: organizationId.optional(),
});
export const updatePresencePreferences = presenceWorkspace.extend(
  presencePreferences.partial().shape,
);
export const presenceActivityMessage = z.strictObject({
  type: z.literal("presence.activity"),
  activity: presenceActivity,
});
export const presenceWatchMessage = z.strictObject({
  type: z.literal("presence.watch"),
  actorIds: z.array(z.uuid()).max(presenceWatchLimit),
  /** Resend every watched state. Without it, the server sends only what the client lacks. */
  refresh: z.literal(true).optional(),
});
export const presenceClientMessage = z.discriminatedUnion("type", [
  presenceActivityMessage,
  presenceWatchMessage,
]);
export const presenceEvent = z
  .object({
    version: z.literal(1),
    type: z.literal("presence"),
    organizationId,
    entries: z.array(z.tuple([z.uuid(), presenceState])).max(presenceWatchLimit),
  })
  .strict();
export type PresenceActivity = z.infer<typeof presenceActivity>;
export type PresenceState = z.infer<typeof presenceState>;
export type PresenceMode = z.infer<typeof presenceMode>;
export type PresencePreferences = z.infer<typeof presencePreferences>;
export type PresenceClientMessage = z.infer<typeof presenceClientMessage>;
export type PresenceEvent = z.infer<typeof presenceEvent>;
export type UpdatePresencePreferences = z.infer<typeof updatePresencePreferences>;
