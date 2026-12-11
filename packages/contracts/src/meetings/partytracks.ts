import { meetingAnswer, meetingDescription, meetingOffer, meetingTrackKind } from "./meetings.ts";
import { z } from "zod";

const resourceId = z.string().min(1).max(256);
export const partytracksConnection = z.object({ sessionId: resourceId });
const mid = z.string().min(1).max(64);
const simulcastOrdering = z.enum(["none", "asciibetical"]);
export const partytracksTrack = z.object({
  location: z.enum(["local", "remote"]),
  trackName: resourceId,
  sessionId: resourceId.optional(),
  mid: mid.optional(),
  simulcast: z
    .object({
      preferredRid: z.string().min(1).max(64),
      priorityOrdering: simulcastOrdering.optional(),
      ridNotAvailable: simulcastOrdering.optional(),
    })
    .optional(),
});
export const partytracksTracks = z.object({
  tracks: z.array(partytracksTrack).min(1).max(48),
  sessionDescription: meetingDescription.optional(),
});
export const partytracksAnswer = z.object({
  sessionDescription: meetingAnswer,
});
export const partytracksClose = z.object({
  tracks: z.array(z.object({ mid })).min(1).max(48),
  sessionDescription: meetingOffer,
  force: z.literal(false),
});
export const partytracksQuality = z.object({
  tracks: z.array(partytracksTrack.extend({ mid })).min(1).max(48),
});
/** Native MIDs classify offered sources; labels never confer permission. */
const partytracksSources = z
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
