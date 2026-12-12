import {
  harnessModelCatalogSchema,
  type HarnessAuthMethod,
  type HarnessKind,
  type HarnessModel,
  type HarnessModelCatalog,
} from "@substrate/contracts/harness-runtime";

import {
  acpAuthRequired,
  type AcpAuthStatus,
  type AcpConfigOption,
  type AcpPeer,
  type OpenAcpPeer,
} from "../acp/api.ts";
import type { AcpLaunch } from "../acp/api.ts";
import {
  diagnosticError,
  diagnosticLog,
  type AcpDiagnosticLog,
} from "../acp/connection/diagnostics.ts";
import { requireAgent } from "../acp/detect/detect.ts";
import { openAcpPeer } from "../acp/index.ts";
import { HarnessError } from "../errors.ts";
import { runtimeLimits } from "../limits.ts";
import { NativeLifecycleError, type Lifecycle } from "../native.ts";
import { Cause, Effect, Result } from "effect";

const { discoveryTimeoutMs, authMethodLimit } = runtimeLimits.discovery;

function acpModels(options: AcpConfigOption[]): HarnessModel[] {
  const option = options.find((entry) => entry.category === "model" && entry.type === "select");
  if (!option) return [];
  return option.values.map((value) => {
    const model: HarnessModel = { id: value.value, name: value.name || value.value };
    if (value.description) model.description = value.description;
    if (value.value === option.currentValue) model.isDefault = true;
    return model;
  });
}

function acpAuth(peer: Pick<AcpPeer, "authMethods" | "capabilities">) {
  return {
    methods: peer.authMethods.slice(0, authMethodLimit).map((method) => {
      const entry: HarnessAuthMethod = { id: method.id, name: method.name, type: method.type };
      if (method.description) entry.description = method.description;
      return entry;
    }),
    signOut: peer.capabilities.logout,
  };
}

function authState(peer: AcpPeer, signal: AbortSignal) {
  const unknown = Effect.succeed<AcpAuthStatus>({ state: "unknown" });
  if (!peer.capabilities.authStatus) return unknown;
  return peer.authStatus(signal).pipe(Effect.catch(() => unknown));
}

export function discoverAcpModels(
  harness: HarnessKind,
  directory: string,
  signal: AbortSignal,
  agents: { openPeer: OpenAcpPeer; requireAgent: typeof requireAgent } = {
    openPeer: openAcpPeer,
    requireAgent,
  },
  launch?: AcpLaunch,
): Lifecycle<Omit<HarnessModelCatalog, "harness">> {
  return Effect.scoped(
    Effect.gen(function* () {
      const agent = launch ?? (yield* agents.requireAgent(harness));
      const peer = yield* Effect.acquireRelease(
        agents.openPeer(agent, {
          cwd: directory,
          signal,
          // Discover URL login methods too. Only the dedicated sign-in peer presents requests.
          onUrl: async () => ({ action: "decline" }),
        }),
        (peer) => peer.close(),
      );
      const auth = acpAuth(peer);
      // RFD get-auth-state: session/options and even session/new may succeed without sign-in, so
      // a model list proves nothing. Ask auth/status when advertised. On unknown (or a failed
      // query) fall back to the auth_required error of setup, as the RFD allows.
      const snapshot = yield* authState(peer, signal);
      const state = snapshot.state;
      const accountAuth = snapshot.accounts ? { ...auth, accounts: snapshot.accounts } : auth;
      if (state === "unauthenticated") return { status: "sign-in" as const, models: [], auth };
      const probe = yield* Effect.result(peer.probeConfigOptions(directory, signal));
      if (Result.isFailure(probe)) {
        const error =
          probe.failure instanceof NativeLifecycleError ? probe.failure.cause : probe.failure;
        if (error instanceof HarnessError && error.code === acpAuthRequired)
          return { status: "sign-in" as const, models: [], auth };
        return yield* Effect.fail(probe.failure);
      }
      const models = acpModels(probe.success);
      // not_required: the RFD says to hide sign-in rather than show "signed in".
      return state === "not_required"
        ? { status: "ready" as const, models }
        : { status: "ready" as const, models, auth: accountAuth };
    }),
  );
}

export const discoverModels = Effect.fn("harness.discoverModels")(function* (
  harness: HarnessKind,
  directory: string,
  signal: AbortSignal = AbortSignal.timeout(discoveryTimeoutMs),
  log?: AcpDiagnosticLog,
  launch?: AcpLaunch,
): Effect.fn.Return<HarnessModelCatalog> {
  return yield* discoverAcpModels(
    harness,
    directory,
    AbortSignal.any([signal, AbortSignal.timeout(discoveryTimeoutMs)]),
    {
      openPeer: (launch, options) => openAcpPeer(launch, { ...options, log }),
      requireAgent,
    },
    launch,
  ).pipe(
    Effect.map((catalog) => harnessModelCatalogSchema.parse({ harness, ...catalog })),
    Effect.catchCause((cause) => {
      const error = Cause.squash(cause);
      diagnosticLog(log, { harness })("acp.discovery.failed", {
        level: "error",
        ...diagnosticError(error),
      });
      return Effect.succeed<HarnessModelCatalog>({ harness, status: "unavailable", models: [] });
    }),
  );
});
