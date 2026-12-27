import { contextEntity, contextFollow } from "./input";
import { expect, test } from "bun:test";

const target = { organizationId: "org", entityId: crypto.randomUUID() };

test("record notification reads require a record UUID", () => {
  expect(contextEntity.parse(target)).toEqual(target);
  expect(contextEntity.safeParse({ ...target, entityId: "not-a-uuid" }).success).toBe(false);
});

test("record following requires an explicit boolean choice", () => {
  for (const following of [true, false])
    expect(contextFollow.parse({ ...target, following })).toEqual({ ...target, following });
  expect(contextFollow.safeParse({ ...target, following: "yes" }).success).toBe(false);
});
