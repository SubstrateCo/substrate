import { notificationKinds } from "../notifications/alerts.ts";
import { notificationGroupsInput, notificationGroupEventsInput } from "./notification-groups.ts";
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
