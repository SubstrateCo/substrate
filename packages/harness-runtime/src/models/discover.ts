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
import {
  diagnosticError,
  diagnosticLog,
  type AcpDiagnosticLog,
} from "../acp/connection/diagnostics.ts";
import { requireAgent } from "../acp/detect/detect.ts";
import { openAcpPeer } from "../acp/index.ts";
import { isolatedCodexLaunch, requireExecutionIsolation } from "../acp/isolation.ts";
import { HarnessError } from "../errors.ts";
import { runtimeLimits } from "../limits.ts";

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

async function authState(peer: AcpPeer, signal: AbortSignal): Promise<AcpAuthStatus> {
  if (!peer.capabilities.authStatus) return { state: "unknown" };
  try {
    return await peer.authStatus(signal);
  } catch {
    return { state: "unknown" };
  }
}

export async function discoverAcpModels(
  harness: HarnessKind,
  directory: string,
  signal: AbortSignal,
  agents: { openPeer: OpenAcpPeer; requireAgent: typeof requireAgent } = {
    openPeer: openAcpPeer,
    requireAgent,
  },
): Promise<Omit<HarnessModelCatalog, "harness">> {
  const peer = await agents.openPeer(await agents.requireAgent(harness), {
    cwd: directory,
    signal,
    // Discover URL login methods too. Only the dedicated sign-in peer presents requests.
    onUrl: async () => ({ action: "decline" }),
  });
  try {
    const auth = acpAuth(peer);
    // RFD get-auth-state: session/options and even session/new may succeed without sign-in, so
    // a model list proves nothing. Ask auth/status when advertised. On unknown (or a failed
    // query) fall back to the auth_required error of setup, as the RFD allows.
    const snapshot = await authState(peer, signal);
    const state = snapshot.state;
    const accountAuth = snapshot.accounts ? { ...auth, accounts: snapshot.accounts } : auth;
    if (state === "unauthenticated") return { status: "sign-in", models: [], auth };
    try {
      const models = acpModels(await peer.probeConfigOptions(directory, signal));
      // not_required: the RFD says to hide sign-in rather than show "signed in".
      return state === "not_required"
        ? { status: "ready", models }
        : { status: "ready", models, auth: accountAuth };
    } catch (error) {
      if (error instanceof HarnessError && error.code === acpAuthRequired)
        return { status: "sign-in", models: [], auth };
      throw error;
    }
  } finally {
    await peer.close();
  }
}

export async function discoverModels(
  harness: HarnessKind,
  directory: string,
  signal: AbortSignal = AbortSignal.timeout(discoveryTimeoutMs),
  log?: AcpDiagnosticLog,
): Promise<HarnessModelCatalog> {
  try {
    requireExecutionIsolation(harness);
    const catalog = await discoverAcpModels(
      harness,
      directory,
      AbortSignal.any([signal, AbortSignal.timeout(discoveryTimeoutMs)]),
      {
        openPeer: (launch, options) => openAcpPeer(launch, { ...options, log }),
        requireAgent: async (kind) => isolatedCodexLaunch(await requireAgent(kind)),
      },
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
