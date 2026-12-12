import { FeatureFlag } from "@substrate/contracts/feature-flags";

import { FeatureFlags } from "./service";
import { expect, test } from "bun:test";
import { Effect } from "effect";

test("concurrent checks share one read, missing keys fail closed, store errors stay distinct", async () => {
  let reads = 0;
  const workflow = Effect.gen(function* () {
    const flags = yield* FeatureFlags;
    const active = FeatureFlag.make("tasks.timeline");
    const absent = FeatureFlag.make("constructor");
    return yield* Effect.all(
      [flags.enabled(active), flags.require(active), Effect.flip(flags.require(absent))],
      { concurrency: "unbounded" },
    );
  });
  const layer = FeatureFlags.layer(async () => {
    reads++;
    return { "tasks.timeline": true };
  });
  expect(await Effect.runPromise(workflow.pipe(Effect.provide(layer)))).toMatchObject([
    true,
    undefined,
    { _tag: "FeatureDisabled" },
  ]);
  expect(reads).toBe(1);
  const failed = FeatureFlags.layer(async () => {
    throw new Error("offline");
  });
  expect(await Effect.runPromise(workflow.pipe(Effect.provide(failed), Effect.flip))).toMatchObject(
    { _tag: "FeatureFlagStoreError" },
  );
});
