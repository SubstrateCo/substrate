import { messagingLimits, reactionInput } from "../messaging/input.ts";
import { notificationKinds } from "../notifications/alerts.ts";
import {
  notificationGroupsInput,
  notificationGroupEventsInput,
  notificationGroupReadInput,
} from "./notification-groups.ts";
import { expect, test } from "bun:test";

const id = "00000000-0000-4000-8000-000000000001";

test("group cursors must be a JSON position with an offset timestamp and a UUID", () => {
  const page = (after: string) =>
    notificationGroupsInput.safeParse({ organizationId: "org", after });
  expect(page(JSON.stringify({ at: "2026-11-10T10:00:00.000001Z", id })).success).toBe(true);
  for (const after of [id, "{}", JSON.stringify({ at: "invalid", id })])
    expect(page(after).success).toBe(false);
});

test("reaction group keys keep the message and the full emoji, including skin tones and joined emoji", () => {
  const accepts = (groupKey: string) =>
    notificationGroupEventsInput.safeParse({
      organizationId: "org",
      groupKey,
    }).success;
  for (const emoji of ["👍", "👍🏽", "👩‍💻"]) expect(accepts(`reaction:${id}:${emoji}`)).toBe(true);
  for (const groupKey of [`reaction:${id}`, `reaction:${id}:`, "reaction:not-a-message:👍"])
    expect(accepts(groupKey)).toBe(false);
});

test("the kind filter accepts every notification kind and nothing else", () => {
  const filtered = (kinds: string) =>
    notificationGroupsInput.safeParse({ organizationId: "org", kinds }).success;
  expect(filtered(notificationKinds.join(","))).toBe(true);
  for (const kind of notificationKinds) expect(filtered(kind)).toBe(true);
  for (const kinds of ["mention,other", "mention,unknown"]) expect(filtered(kinds)).toBe(false);
});

test("accepted reaction text remains readable through group events and read requests", () => {
  const through = JSON.stringify({ at: "2026-11-10T10:00:00Z", id });
  for (const emoji of [
    "👍",
    "❤".repeat(33),
    "❤".repeat(messagingLimits.emoji),
    "👍".repeat(32),
    "\n",
  ]) {
    const reaction = reactionInput.parse({ organizationId: "org", messageId: id, emoji });
    const groupKey = `reaction:${reaction.messageId}:${reaction.emoji}`;
    expect(notificationGroupEventsInput.parse({ organizationId: "org", groupKey }).groupKey).toBe(
      groupKey,
    );
    expect(
      notificationGroupReadInput.parse({ organizationId: "org", groupKey, through }).groupKey,
    ).toBe(groupKey);
  }
  for (const emoji of [
    "❤".repeat(messagingLimits.emoji + 1),
    `${"❤".repeat(messagingLimits.emoji)}\n`,
  ])
    expect(
      notificationGroupEventsInput.safeParse({
        organizationId: "org",
        groupKey: `reaction:${id}:${emoji}`,
      }).success,
    ).toBe(false);
});
