import { messagingLimits, reactionInput } from "../messaging/input.ts";
import { notificationGroupEventsInput, notificationGroupReadInput } from "./notification-groups.ts";
import { expect, test } from "bun:test";

const id = "00000000-0000-4000-8000-000000000001";

test("accepted reaction text remains readable through group events and read requests", () => {
  const through = JSON.stringify({ at: "2026-11-10T10:00:00Z", id });
  for (const emoji of [
    "👍🏽",
    "👩‍💻",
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
