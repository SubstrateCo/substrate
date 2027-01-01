import type { DiagnosticLog } from "@substrate/agent-daemon-client/diagnostic-log";
import { harnessConfiguration } from "@substrate/contracts/agent-tools";
import type { HarnessConfiguration, HarnessErrorCode } from "@substrate/contracts/harness-runtime";

import {
  type Authorization,
  type DesktopSessionAuthority,
  HarnessAccessDenied,
} from "../../session/desktop-session-authority.ts";
import { HarnessWorkerError, type HarnessWorker } from "../worker/protocol.ts";
import {
  attempt,
  type HarnessOperationError,
  operationError,
  unavailable,
} from "./command-runtime.ts";
import { homedAgentsByOrganization } from "./local-configuration.ts";
import { Cause, Effect, Result } from "effect";

export function createWorkspaceSync(
  authority: DesktopSessionAuthority,
  diagnostic?: DiagnosticLog,
) {
  const configured = new Set<string>();
  const errors = new Map<string, HarnessErrorCode>();

  const load = Effect.fn("Harness.loadWorkspaces")(function* (
    auth: Authorization,
    ready: Effect.Effect<boolean>,
  ) {
    const generation = authority.generation;
    const catalog = yield* attempt(() => authority.catalog());
    if (!(yield* ready)) return yield* Effect.fail(unavailable());
    // Include organizations with agents homed here and the one shown in the active window.
    const homed = homedAgentsByOrganization(catalog);
    if (!homed.has(auth.organizationId)) homed.set(auth.organizationId, []);
    const names = new Map(catalog.organizations.map(({ id, name }) => [id, name]));
    const fallbackNames = yield* Effect.cached(attempt(() => authority.organizationNames()));
    const resolved = yield* Effect.forEach(
      [...homed],
      ([organizationId, agents]) =>
        Effect.gen(function* () {
          const settings = yield* attempt(() => authority.appSettings(organizationId));
          let organizationName = names.get(organizationId);
          if (agents.length && !organizationName) {
            const fallback = yield* fallbackNames;
            organizationName = fallback.find(({ id }) => id === organizationId)?.name;
            if (!organizationName)
              return yield* operationError("Agent workspace name unavailable.");
          }
          return yield* Effect.try({
            try: () =>
              harnessConfiguration({
                agents,
                enabledApps: settings.enabledApps,
                organizationId,
                organizationName,
              }),
            catch: operationError,
          });
        }).pipe(
          Effect.catch((error) => {
            if (error.cause instanceof HarnessAccessDenied) return Effect.fail(error);
            diagnostic?.("harness.configuration.failed", {
              operation: "settings",
              code: Cause.isTimeoutError(error.cause) ? "timeout" : "unavailable",
            });
            return Effect.succeed(undefined);
          }),
        ),
      { concurrency: "unbounded" },
    );
    // A reconnect aborts outstanding settings reads. Missing results are not revocations.
    if (generation !== authority.generation || !(yield* ready))
      return yield* Effect.fail(unavailable());
    yield* attempt((signal) => authority.confirm(auth, signal));
    if (!(yield* ready)) return yield* Effect.fail(unavailable());
    return resolved.filter((configuration) => configuration !== undefined);
  });

  const apply = Effect.fn("Harness.configureWorkspaces")(function* (
    worker: HarnessWorker,
    configurations: HarnessConfiguration[],
    ready: Effect.Effect<boolean>,
    retire: () => void,
  ) {
    errors.clear();
    const revoke = Effect.fn("Harness.revoke")(function* (organizationId: string) {
      configured.delete(organizationId);
      // A failed or interrupted revocation cannot leave stale workspace access.
      yield* attempt(() =>
        worker.request("configure", harnessConfiguration({ agents: [], organizationId })),
      ).pipe(Effect.onError(() => Effect.sync(retire)));
      if (!(yield* ready)) return yield* Effect.fail(unavailable());
    });
    const available = new Set(configurations.map(({ organizationId }) => organizationId));
    // Close removed sessions before healthy organizations refresh.
    const removed = [...configured].filter((id) => !available.has(id));
    for (const id of removed) yield* revoke(id);
    let failure: HarnessOperationError | undefined;
    for (const configuration of configurations) {
      const result = yield* Effect.result(
        attempt(() => worker.request("configure", configuration)).pipe(
          // The worker may have applied a configuration that we never recorded.
          Effect.onInterrupt(() => Effect.sync(retire)),
        ),
      );
      if (!(yield* ready)) return yield* Effect.fail(unavailable());
      if (Result.isSuccess(result)) {
        configured.add(configuration.organizationId);
        continue;
      }
      const error = result.failure.cause;
      if (
        error instanceof HarnessAccessDenied ||
        (error instanceof HarnessWorkerError && error.code === "worker-stopped")
      )
        return yield* result.failure;
      diagnostic?.("harness.configuration.failed", {
        operation: "configure",
        code: error instanceof HarnessWorkerError ? error.code : "harness-error",
      });
      failure = result.failure;
      if (error instanceof HarnessWorkerError) errors.set(configuration.organizationId, error.code);
      yield* revoke(configuration.organizationId);
    }
    if (!configured.size && failure) return yield* failure;
  });

  return { configured, errors, load, apply };
}
