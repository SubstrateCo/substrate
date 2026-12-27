import { presenceClientMessage, updatePresencePreferences } from "./index";
import { expect, test } from "bun:test";

const id = "00000000-0000-4000-8000-000000000001";

test("presence wire rejects excess watches, identity spoofing and timestamps", () => {
  expect(
    presenceClientMessage.safeParse({
      type: "presence.watch",
      actorIds: Array.from({ length: 101 }, () => id),
    }).success,
  ).toBe(false);
  expect(
    presenceClientMessage.safeParse({
      type: "presence.activity",
      activity: "active",
      actorId: id,
    }).success,
  ).toBe(false);
  expect(
    presenceClientMessage.safeParse({
      type: "presence.activity",
      activity: "active",
      userId: "victim",
    }).success,
  ).toBe(false);
  expect(
    presenceClientMessage.safeParse({
      type: "presence.activity",
      activity: "away",
      timestamp: 123,
    }).success,
  ).toBe(false);
});

test("presence preferences cannot select another user", () => {
  const patch = { organizationId: "org", partnerSharing: false };
  expect(updatePresencePreferences.safeParse(patch).success).toBe(true);
  expect(updatePresencePreferences.safeParse({ ...patch, userId: "victim" }).success).toBe(false);
});
