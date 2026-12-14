import { rotateBuilds } from "./rotate-builds";
import { expect, test } from "bun:test";

test("a lone current tab retires stale builds but keeps shares and other origin caches", async () => {
  const current = "substrate-precache-v2-current";
  const retained = [current, "substrate-incoming-shares", "other-precache-v2-old"];
  const names = new Set([...retained, "substrate-precache-v2-old", "substrate-precache-v2-older"]);
  const storage = {
    keys: async () => [...names],
    delete: async (key: string) => names.delete(key),
  };
  await rotateBuilds(storage, current, async () => false);
  expect(names.size).toBe(5);
  await rotateBuilds(storage, "substrate-precache-v2-missing", async () => true);
  expect(names.size).toBe(5);
  await rotateBuilds(storage, current, async () => true);
  expect([...names]).toEqual(retained);
});
