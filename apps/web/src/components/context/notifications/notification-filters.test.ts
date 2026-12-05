import { notificationFilterInput } from "./inbox-model";
import { expect, test } from "bun:test";

test("notification filters omit unset choices and canonicalize the selected types", () => {
  expect(notificationFilterInput({})).toEqual({ filter: "all", kinds: undefined });
  expect(
    notificationFilterInput({
      status: { operator: "is", values: ["read"] },
      type: { operator: "is", values: ["reply", "mention", "reply"] },
    }),
  ).toEqual({ filter: "read", kinds: "mention,reply" });
  expect(notificationFilterInput({ type: { operator: "is", values: ["update"] } })).toEqual({
    filter: "all",
    kinds: "update",
  });
});
