import { meetingDescription, meetingParticipantInput, meetingTrackKind } from "./meetings.ts";
import { z } from "zod";

export const partytracksContext = meetingParticipantInput;
const resourceId = z.string().min(1).max(256);
export const partytracksConnection = z.object({ sessionId: resourceId });
const mid = z.string().min(1).max(64);
const track = z.object({
  location: z.enum(["local", "remote"]),
  trackName: resourceId,
  sessionId: resourceId.optional(),
  mid: mid.optional(),
  simulcast: z
    .object({
      preferredRid: z.string().min(1).max(64),
      priorityOrdering: z.enum(["none", "asciibetical"]).optional(),
      ridNotAvailable: z.enum(["none", "asciibetical"]).optional(),
    })
    .optional(),
});
export const partytracksTracks = z.object({
  tracks: z.array(track).min(1).max(48),
  sessionDescription: meetingDescription.optional(),
});
export const partytracksAnswer = z.object({
  sessionDescription: meetingDescription.extend({ type: z.literal("answer") }),
});
export const partytracksClose = z.object({
  tracks: z.array(z.object({ mid })).min(1).max(48),
  sessionDescription: meetingDescription.extend({ type: z.literal("offer") }),
  force: z.literal(false),
});
export const partytracksQuality = z.object({
  tracks: z.array(track.extend({ mid })).min(1).max(48),
});
/** Native MIDs classify offered sources; labels never confer permission. */
export const partytracksSources = z
  .record(z.string().min(1).max(128), meetingTrackKind)
  .refine((sources) => Object.keys(sources).length <= 16);
type CaptureSources = z.output<typeof partytracksSources>;
export const partytracksSourceHeaders = z.object({
  "x-substrate-media-sources": z
    .string()
    .default("{}")
    .transform((raw, context): CaptureSources => {
      try {
        const parsed = partytracksSources.safeParse(JSON.parse(raw));
        if (parsed.success) return parsed.data;
      } catch {
        // Invalid JSON and invalid mappings have the same public validation result.
      }
      context.addIssue({ code: "custom", message: "Invalid media sources." });
      return z.NEVER;
    }),
  /**
   * "sending": the client reports in heartbeats when its pushes send media, so the server
   * lists a publication only then. Any other value or none is an older client.
   */
  "x-substrate-media-announce": z
    .string()
    .optional()
    .transform((value) => value === "sending"),
});
