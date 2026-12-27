import { untilBlockedBy } from "./locks";
import { test } from "bun:test";
import { rejects } from "node:assert/strict";

test("a pending request with no observed blocker fails the wait", async () => {
  await rejects(
    untilBlockedBy(-1, Promise.withResolvers<void>().promise),
    /did not block behind backend -1/,
  );
});
