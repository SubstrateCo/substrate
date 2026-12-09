import { meetingHeartbeatInput, meetingQualityInput, meetingSubscribeInput } from "./meetings";
import { expect, test } from "bun:test";

const participant = {
  organizationId: crypto.randomUUID(),
  conversationId: crypto.randomUUID(),
  callId: crypto.randomUUID(),
  participantId: crypto.randomUUID(),
  connectionId: crypto.randomUUID(),
};

test("meeting source status is explicit and missing or invalid states cannot become enabled", () => {
  const heartbeat = { ...participant, receiveAudio: true, receiveVideo: true, receiveScreen: true };
  expect(meetingHeartbeatInput.safeParse(heartbeat).success).toBe(false);
  expect(
    meetingHeartbeatInput.safeParse({
      ...heartbeat,
      sources: { microphone: true, camera: "on", screen: false },
    }).success,
  ).toBe(false);
  const sources = { microphone: false, camera: true, screen: false };
  expect(meetingHeartbeatInput.parse({ ...heartbeat, sources }).sources).toEqual(sources);
});

test("subscription quality defaults to high and low tracks must be requested", () => {
  const trackId = crypto.randomUUID();
  expect(meetingSubscribeInput.parse({ ...participant, trackIds: [trackId] }).lowTrackIds).toEqual(
    [],
  );
  expect(
    meetingSubscribeInput.safeParse({
      ...participant,
      trackIds: [trackId],
      lowTrackIds: [crypto.randomUUID()],
    }).success,
  ).toBe(false);
  expect(
    meetingSubscribeInput.parse({ ...participant, trackIds: [trackId], lowTrackIds: [trackId] })
      .lowTrackIds,
  ).toEqual([trackId]);
});

test("quality switches require a bounded list of explicit layer selections", () => {
  const track = { trackId: crypto.randomUUID(), quality: "low" as const };
  expect(meetingQualityInput.safeParse({ ...participant, tracks: [] }).success).toBe(false);
  expect(
    meetingQualityInput.safeParse({
      ...participant,
      tracks: Array.from({ length: 49 }, () => track),
    }).success,
  ).toBe(false);
  expect(
    meetingQualityInput.safeParse({ ...participant, tracks: [{ ...track, quality: "auto" }] })
      .success,
  ).toBe(false);
  expect(meetingQualityInput.parse({ ...participant, tracks: [track] }).tracks).toEqual([track]);
});
