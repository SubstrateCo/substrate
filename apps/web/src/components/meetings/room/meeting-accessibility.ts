import type { MeetingActiveConnectionState } from "../media/types";
import type { MeetingParticipantView } from "./meeting-stage";

export type MeetingSessionAccessibility = {
  id: string;
  "aria-label": string;
  "aria-description": string;
};

export function meetingParticipantAccessibility(
  participant: MeetingParticipantView,
  surface: "tile" | "list",
) {
  const description: string[] = [];
  if (participant.local) description.push("You.");
  if (participant.host) description.push("Host.");
  if (participant.microphoneEnabled === false) description.push("Microphone muted.");
  else {
    description.push(
      participant.microphoneEnabled ? "Microphone on." : "Microphone state unavailable.",
    );
    // These observations come from sampled audio energy, not a live speaker-turn detector.
    if (participant.speaking === undefined) description.push("Voice activity unavailable.");
    else
      description.push(
        participant.speaking
          ? "Recent voice activity detected (estimated)."
          : "No recent voice activity detected (estimated).",
      );
  }
  if (participant.connection)
    description.push(
      participant.connection === "connecting" ? "Connecting media." : "Reconnecting media.",
    );
  return {
    id: `meeting-participant-${surface}-${participant.id}`,
    "aria-label": participant.name,
    "aria-description": description.join(" "),
  };
}

export type MeetingSessionState =
  | "preview"
  | "joining"
  | "joined"
  | "ended"
  | "idle"
  | "removed"
  | "timed-out";

const sessionDescriptions: Record<Exclude<MeetingSessionState, "joined">, string> = {
  preview: "Preview. You have not joined this meeting.",
  joining: "Joining this meeting.",
  ended: "Your meeting session has ended.",
  idle: "You left this idle meeting.",
  removed: "You no longer have access to this meeting.",
  "timed-out": "The meeting time limit was reached.",
};

const connectionDescriptions: Record<MeetingActiveConnectionState, string> = {
  connecting: "Connecting media.",
  connected: "Media connected.",
  reconnecting: "Reconnecting media.",
  error: "Media connection lost.",
};

export function meetingSessionDescription(
  state: MeetingSessionState,
  connection: MeetingActiveConnectionState = "connecting",
) {
  return state === "joined"
    ? `Joined this meeting. ${connectionDescriptions[connection]}`
    : sessionDescriptions[state];
}
