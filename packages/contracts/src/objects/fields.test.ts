import { fieldDeletionPolicy } from "./fields.ts";
import { expect, test } from "bun:test";

test("an arbitrary primary ID applies only within the definition that declares it", () => {
  const id = crypto.randomUUID();
  expect(fieldDeletionPolicy({ primaryFieldId: id }, id)).toEqual({
    requiredForIdentity: true,
    canDelete: false,
  });
  expect(fieldDeletionPolicy({ primaryFieldId: crypto.randomUUID() }, id)).toEqual({
    requiredForIdentity: false,
    canDelete: false,
  });
});
