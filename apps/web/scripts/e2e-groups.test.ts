import { groupKeys } from "./e2e-groups";
import { expect, test } from "bun:test";

test("one spec edit reruns one group; shared code reruns all groups", () => {
  const specs = {
    "e2e/meetings/toggle.spec.ts": "a",
    "e2e/messaging/read.spec.ts": "b",
    "e2e/messaging/send.spec.ts": "c",
    "e2e/crm/contacts.spec.ts": "d",
  };
  const warm = groupKeys("shared", specs);
  const misses = (shared: string, files: Record<string, string>) =>
    [...groupKeys(shared, files)].flatMap(([name, key]) => (warm.get(name) === key ? [] : [name]));
  expect(misses("shared", specs)).toEqual([]);
  expect(misses("shared", { ...specs, "e2e/messaging/read.spec.ts": "new" })).toEqual([
    "messaging",
  ]);
  expect(misses("shared", { ...specs, "e2e/crm/new.spec.ts": "e" })).toEqual(["crm"]);
  expect(misses("changed", specs)).toEqual(["crm", "meetings", "messaging"]);
});
