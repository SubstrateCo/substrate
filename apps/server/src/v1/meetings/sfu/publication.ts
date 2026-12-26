import type { MeetingTrackKind } from "@substrate/contracts/meetings";
import { ValidationError } from "@substrate/database";

type Track = { mid: string; kind: MeetingTrackKind };
type Direction = "sendonly" | "sendrecv" | "recvonly" | "inactive";

function directionOf(lines: string, inherited: Direction): Direction {
  const directions = [
    ...lines.matchAll(/(?:^|\r?\n)a=(sendonly|sendrecv|recvonly|inactive)(?=\r?\n|$)/g),
  ];
  if (directions.length > 1) throw new ValidationError("Ambiguous media direction.");
  // SAFETY: the regex capture contains exactly one of the Direction literals.
  return (directions[0]?.[1] as Direction | undefined) ?? inherited;
}

function sectionsOf(sdp: string) {
  const [session = "", ...media] = sdp.split(/(?:^|\r?\n)m=/);
  const inherited = directionOf(session, "sendrecv");
  return media.map((section) => {
    const header = /^(\S+)[ \t]+(\d+)(?:\/\d+)?(?=\s|$)/.exec(section);
    if (!header) throw new ValidationError("The SDP media section requires a numeric port.");
    const mid = /(?:^|\r?\n)a=mid:([^\r\n]+)/.exec(section)?.[1];
    const direction = directionOf(section, inherited);
    return {
      media: header[1],
      rejected: header[2] === "0",
      mid,
      sends: direction === "sendonly" || direction === "sendrecv",
    };
  });
}

/** Authorize the whole SDP, including inherited and default sending directions. */
export function validateMediaDescription(sdp: string, allowed: readonly Track[]) {
  const sections = sectionsOf(sdp);
  const mids = sections.flatMap((section) => (section.mid ? [section.mid] : []));
  if (new Set(mids).size !== mids.length) throw new ValidationError("Duplicate media identifiers.");
  for (const section of sections) {
    if (!section.rejected && section.media !== "audio" && section.media !== "video")
      throw new ValidationError("The SDP contains an unauthorized media transport.");
    if (section.rejected || !section.sends) continue;
    const track = allowed.find((track) => track.mid === section.mid);
    if (!track || section.media !== (track.kind === "audio" ? "audio" : "video"))
      throw new ValidationError("The SDP contains an unauthorized sending media section.");
  }
  return sections;
}

export function validatePublication(
  sdp: string,
  tracks: readonly Track[],
  existing: readonly Track[] = [],
) {
  const sections = validateMediaDescription(sdp, [...existing, ...tracks]);
  for (const track of tracks) {
    const section = sections.find((section) => section.mid === track.mid);
    const sending = section && !section.rejected && section.sends;
    if (!sending || section.media !== (track.kind === "audio" ? "audio" : "video"))
      throw new ValidationError(
        "Publication tracks must match the offered sending audio and video sections.",
      );
  }
}
