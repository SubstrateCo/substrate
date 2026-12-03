import { meetingQualityInput, meetingSubscribeInput } from "./meetings";
import { expect, test } from "bun:test";

const participant = {
  organizationId: crypto.randomUUID(),
  conversationId: crypto.randomUUID(),
  callId: crypto.randomUUID(),
  participantId: crypto.randomUUID(),
  connectionId: crypto.randomUUID(),
};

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
