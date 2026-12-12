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
import { nativeCall, runLifecycle } from "../native.ts";
import { Effect, Result } from "effect";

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
  return nativeCall(() => peer.authStatus(signal)).pipe(Effect.catch(() => unknown));
}

export async function discoverAcpModels(
  harness: HarnessKind,
  directory: string,
  signal: AbortSignal,
  agents: { openPeer: OpenAcpPeer; requireAgent: typeof requireAgent } = {
    openPeer: openAcpPeer,
    requireAgent,
  },
  launch?: AcpLaunch,
): Promise<Omit<HarnessModelCatalog, "harness">> {
  return runLifecycle(
    Effect.scoped(
      Effect.gen(function* () {
        const agent = launch ?? (yield* nativeCall(() => agents.requireAgent(harness)));
        const peer = yield* Effect.acquireRelease(
          nativeCall(() =>
            agents.openPeer(agent, {
              cwd: directory,
              signal,
              // Discover URL login methods too. Only the dedicated sign-in peer presents requests.
              onUrl: async () => ({ action: "decline" }),
            }),
          ),
          (peer) => Effect.promise(() => peer.close()),
        );
        const auth = acpAuth(peer);
        // RFD get-auth-state: session/options and even session/new may succeed without sign-in, so
        // a model list proves nothing. Ask auth/status when advertised. On unknown (or a failed
        // query) fall back to the auth_required error of setup, as the RFD allows.
        const snapshot = yield* authState(peer, signal);
        const state = snapshot.state;
        const accountAuth = snapshot.accounts ? { ...auth, accounts: snapshot.accounts } : auth;
        if (state === "unauthenticated") return { status: "sign-in" as const, models: [], auth };
        const probe = yield* Effect.result(
          nativeCall(() => peer.probeConfigOptions(directory, signal)),
        );
        if (Result.isFailure(probe)) {
          const error = probe.failure.cause;
          if (error instanceof HarnessError && error.code === acpAuthRequired)
            return { status: "sign-in" as const, models: [], auth };
          return yield* probe.failure;
        }
        const models = acpModels(probe.success);
        // not_required: the RFD says to hide sign-in rather than show "signed in".
        return state === "not_required"
          ? { status: "ready" as const, models }
          : { status: "ready" as const, models, auth: accountAuth };
      }),
    ),
  );
}

export async function discoverModels(
  harness: HarnessKind,
  directory: string,
  signal: AbortSignal = AbortSignal.timeout(discoveryTimeoutMs),
  log?: AcpDiagnosticLog,
  launch?: AcpLaunch,
): Promise<HarnessModelCatalog> {
  try {
    const catalog = await discoverAcpModels(
      harness,
      directory,
      AbortSignal.any([signal, AbortSignal.timeout(discoveryTimeoutMs)]),
      {
        openPeer: (launch, options) => openAcpPeer(launch, { ...options, log }),
        requireAgent,
      },
      launch,
    );
    return harnessModelCatalogSchema.parse({ harness, ...catalog });
  } catch (error) {
    diagnosticLog(log, { harness })("acp.discovery.failed", {
      level: "error",
      ...diagnosticError(error),
    });
    return { harness, status: "unavailable", models: [] };
  }
}
