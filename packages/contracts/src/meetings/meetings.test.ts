import { meetingSubscribeInput } from "./meetings";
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
