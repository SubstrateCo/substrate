import { meetingSubscribeInput } from "./meetings";
import { expect, test } from "bun:test";

const participant = {
  organizationId: crypto.randomUUID(),
  conversationId: crypto.randomUUID(),
  callId: crypto.randomUUID(),
  participantId: crypto.randomUUID(),
  connectionId: crypto.randomUUID(),
};

test("low quality tracks must be requested tracks", () => {
  const trackId = crypto.randomUUID();
  expect(
    meetingSubscribeInput.safeParse({
      ...participant,
      trackIds: [trackId],
      lowTrackIds: [crypto.randomUUID()],
    }).success,
  ).toBe(false);
  expect(
    meetingSubscribeInput.safeParse({ ...participant, trackIds: [trackId], lowTrackIds: [trackId] })
      .success,
  ).toBe(true);
});
