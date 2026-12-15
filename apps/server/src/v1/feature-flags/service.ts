import type { FeatureFlag, FlagSnapshot } from "@substrate/contracts/feature-flags";

import type { WorkspaceScope } from "../../shared/scope/types";
import { ServiceError, serviceResult } from "../../shared/service-result";
import { Context, Effect, Layer, Schema } from "effect";

export class FeatureDisabled extends Schema.TaggedError<
  FeatureDisabled,
  { readonly brand: unique symbol }
>()("FeatureDisabled", {
  key: Schema.String,
}) {}
export class FeatureFlagStoreError extends Schema.TaggedError<
  FeatureFlagStoreError,
  { readonly brand: unique symbol }
>()("FeatureFlagStoreError", { cause: Schema.Defect() }) {}

export class FeatureFlags extends Context.Service<
  FeatureFlags,
  {
    snapshot: Effect.Effect<FlagSnapshot, FeatureFlagStoreError>;
    enabled: (flag: FeatureFlag) => Effect.Effect<boolean, FeatureFlagStoreError>;
    require: (flag: FeatureFlag) => Effect.Effect<void, FeatureDisabled | FeatureFlagStoreError>;
  }
>()("@substrate/server/FeatureFlags") {
  static layer(load: () => Promise<FlagSnapshot>) {
    return Layer.effect(
      FeatureFlags,
      Effect.gen(function* () {
        const snapshot = yield* Effect.cached(
          Effect.tryPromise({ try: load, catch: (cause) => new FeatureFlagStoreError({ cause }) }),
        );
        const enabled = Effect.fn("FeatureFlags.enabled")(function* ({ key }: FeatureFlag) {
          const flags = yield* snapshot;
          if (!Object.hasOwn(flags, key)) {
            yield* Effect.logDebug("Unknown or archived feature flag", { key });
            return false;
          }
          return flags[key] === true;
        });
        return FeatureFlags.of({
          snapshot,
          enabled,
          require: Effect.fn("FeatureFlags.require")(function* (flag) {
            if (!(yield* enabled(flag))) return yield* new FeatureDisabled({ key: flag.key });
          }),
        });
      }),
    );
  }
}

export function withFeatureFlags<A>(
  scope: WorkspaceScope,
  work: Effect.Effect<A, FeatureDisabled | FeatureFlagStoreError, FeatureFlags>,
) {
  return serviceResult(() =>
    Effect.runPromise(
      work.pipe(
        Effect.provide(FeatureFlags.layer(() => scope.repositories.organizations.featureFlags())),
        Effect.catchTag("FeatureDisabled", () =>
          Effect.fail(new ServiceError("NOT_FOUND", "Feature unavailable.")),
        ),
      ),
    ),
  );
}
