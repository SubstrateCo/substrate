import { settleDatabaseOperations } from "./databases";
import { expect, test } from "bun:test";
import { rejects } from "node:assert/strict";

test("a failed shard waits for the last created database before cleanup", async () => {
  const names: string[] = [];
  const late = Promise.withResolvers<void>();
  const failure = new Error("create failed");
  const cleanup = settleDatabaseOperations([
    Promise.reject(failure),
    late.promise.then(() => names.push("late_test")),
  ]).finally(() => expect(names).toEqual(["late_test"]));
  const checked = rejects(cleanup, failure);
  await Bun.sleep(0);
  late.resolve();
  await checked;
});
