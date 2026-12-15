import {
  meetingParticipantAccessibility,
  meetingSessionDescription,
} from "./meeting-accessibility";
import type { MeetingParticipantView } from "./meeting-stage";
import { describe, expect, test } from "bun:test";

const participant: MeetingParticipantView = {
  id: "endpoint-1",
  name: "Alex",
  local: false,
  host: false,
  microphoneEnabled: true,
};

describe("meeting accessibility", () => {
  test("keeps participant identity and name stable when activity changes", () => {
    const silent = meetingParticipantAccessibility({ ...participant, speaking: false }, "tile");
    const speaking = meetingParticipantAccessibility({ ...participant, speaking: true }, "tile");
    expect(speaking.id).toBe(silent.id);
    expect(speaking["aria-label"]).toBe("Alex");
    expect(silent["aria-label"]).toBe("Alex");
    expect(speaking["aria-description"]).toBe(
      "Microphone on. Recent voice activity detected (estimated).",
    );
    expect(silent["aria-description"]).toBe(
      "Microphone on. No recent voice activity detected (estimated).",
    );
  });

  test("does not describe stale activity as speaking after mute", () => {
    const muted = meetingParticipantAccessibility(
      { ...participant, microphoneEnabled: false, speaking: true },
      "tile",
    );
    expect(muted["aria-description"]).toBe("Microphone muted.");
  });

  test("distinguishes unavailable activity from a negative observation", () => {
    expect(meetingParticipantAccessibility(participant, "tile")["aria-description"]).toBe(
      "Microphone on. Voice activity unavailable.",
    );
  });

  test("distinguishes same-named participants and simultaneous UI surfaces", () => {
    const tile = meetingParticipantAccessibility(participant, "tile");
    const row = meetingParticipantAccessibility(participant, "list");
    const other = meetingParticipantAccessibility({ ...participant, id: "endpoint-2" }, "tile");
    expect(tile.id).not.toBe(row.id);
    expect(tile.id).not.toBe(other.id);
    expect(row["aria-label"]).toBe(tile["aria-label"]);
    expect(row["aria-description"]).toBe(tile["aria-description"]);
  });

  test("describes local identity, host role and media recovery without renaming the participant", () => {
    const attributes = meetingParticipantAccessibility(
      { ...participant, local: true, host: true, connection: "reconnecting" },
      "list",
    );
    expect(attributes["aria-label"]).toBe("Alex");
    expect(attributes["aria-description"]).toBe(
      "You. Host. Microphone on. Voice activity unavailable. Reconnecting media.",
    );
  });

  test("does not claim microphone state when it is unknown", () => {
    expect(
      meetingParticipantAccessibility({ ...participant, microphoneEnabled: undefined }, "tile")[
        "aria-description"
      ],
    ).toBe("Microphone state unavailable. Voice activity unavailable.");
  });

  test("distinguishes preview and membership from media connection", () => {
    expect(meetingSessionDescription("preview")).toBe("Preview. You have not joined this meeting.");
    expect(meetingSessionDescription("joining")).toBe("Joining this meeting.");
    expect(meetingSessionDescription("joined", "connecting")).toBe(
      "Joined this meeting. Connecting media.",
    );
    expect(meetingSessionDescription("joined", "connected")).toBe(
      "Joined this meeting. Media connected.",
    );
    expect(meetingSessionDescription("joined", "reconnecting")).toBe(
      "Joined this meeting. Reconnecting media.",
    );
    expect(meetingSessionDescription("joined", "error")).toBe(
      "Joined this meeting. Media connection lost.",
    );
  });

  test("distinguishes local departure from a meeting time limit", () => {
    expect(meetingSessionDescription("ended")).toBe("Your meeting session has ended.");
    expect(meetingSessionDescription("idle")).toBe("You left this idle meeting.");
    expect(meetingSessionDescription("removed")).toBe("You no longer have access to this meeting.");
    expect(meetingSessionDescription("timed-out")).toBe("The meeting time limit was reached.");
  });
});
