import { badgeCount } from "./app-badge";
import { expect, test } from "bun:test";

const summary = {
  count: 7,
  organizations: [{ organizationId: "org", count: 7 }],
  timeZone: null,
};

test("the badge shows the account's attention count", async () => {
  expect(await badgeCount(Response.json({ success: true, data: summary }))).toBe(7);
});

test("a signed-out or blocked account clears the badge", async () => {
  expect(await badgeCount(new Response(null, { status: 401 }))).toBe(0);
  expect(await badgeCount(Response.json({ success: false }, { status: 403 }))).toBe(0);
});

test("an unreadable response keeps the last badge", async () => {
  expect(await badgeCount(new Response("oops", { status: 500 }))).toBeNull();
  const invalid = { success: true, data: { count: -1, organizations: [] } };
  expect(await badgeCount(Response.json(invalid))).toBeNull();
});
