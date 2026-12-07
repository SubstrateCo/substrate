import {
  collaborationInvitations,
  sharedConversationName,
  sharedPartnerLabel,
} from "./collaboration";
import { expect, test } from "bun:test";

const invitation = {
  id: "i1",
  organizationName: "Orbit Studio",
  email: "dana@orbit.test",
  expiresAt: "2026-12-10T00:00:00Z",
  deliveryAttempts: 0,
  deliveredAt: null,
};

test("incoming invitations need review and show the inviting organization", () => {
  expect(collaborationInvitations([{ ...invitation, incoming: true }])[0]).toMatchObject({
    name: "Orbit Studio",
    type: "Connection request",
    status: "Needs review",
  });
});

test("a sent invitation whose email failed five times says it was not delivered", () => {
  const [waiting, failed] = collaborationInvitations([
    { ...invitation, incoming: false, deliveryAttempts: 4 },
    { ...invitation, incoming: false, deliveryAttempts: 5 },
  ]);
  expect(waiting).toMatchObject({ name: "dana@orbit.test", status: "Waiting for approval" });
  expect(failed).toMatchObject({ status: "Email not delivered" });
});

test("a channel the viewer cannot open has no name; one without a display name is a Channel", () => {
  expect(sharedConversationName({ displayName: null, accessible: false })).toBeUndefined();
  expect(sharedConversationName({ displayName: null, accessible: true })).toBe("Channel");
});

test("several partners show the first and how many more", () => {
  expect(
    sharedPartnerLabel({ partnerOrganizationName: "Orbit", partnerOrganizationCount: 3 }),
  ).toBe("Orbit and 2 more");
});
