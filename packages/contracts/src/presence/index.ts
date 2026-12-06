import { z } from "zod";

export const presenceWatchLimit = 100;
export const presenceActivity = z.enum(["active", "away"]);
export const presenceState = z.enum(["active", "away", "offline"]);
export const presenceMode = z.enum(["automatic", "away", "offline"]);
export const presencePreferences = z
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
    organizationId: z.string().min(1).max(200).optional(),
  })
  .strict();
export const updatePresencePreferences = presenceWorkspace
  .extend({
    mode: presenceMode.optional(),
    expiresAt: z.iso.datetime({ offset: true }).nullable().optional(),
    sharing: z.boolean().optional(),
    partnerSharing: z.boolean().optional(),
  })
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
    organizationId: z.string().min(1).max(200),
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
