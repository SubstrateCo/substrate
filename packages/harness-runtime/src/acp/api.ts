import type {
  HarnessAuthAccount,
  HarnessAuthMethod,
  HarnessErrorCode,
  HarnessKind,
  HarnessSessionStatus,
  QuotaSnapshot,
} from "@substrate/contracts/harness-runtime";

import type { AdapterContext } from "../adapters/types.ts";
import type { Lifecycle } from "../native.ts";
import type { AcpDiagnosticLog } from "./connection/diagnostics.ts";
import type { Effect } from "effect";

export type AcpProtocolVersion = 1 | 2;

export interface AcpLaunch {
  harness: HarnessKind;
  command: string;
  args: string[];
  env?: Record<string, string>;
  version: string;
}

export type AcpPrefixChannel = "systemPrompt" | "instructions";

export interface AcpPeerCapabilities {
  loadSession: boolean;
  resume: boolean;
  close: boolean;
  delete: boolean;
  /** session/options (draft): config options without a session. */
  sessionOptions: boolean;
  /** session/status (draft): a side-effect-free residency and activity snapshot. */
  sessionStatus: boolean;
  sessionTitle: boolean;
  additionalDirectories: boolean;
  systemPrompt: { append: boolean; override: boolean };
  mcp: { http: boolean; sse: boolean; stdio: boolean; acp: boolean };
  /** _session/steering extension or a peer that accepts session/prompt while busy. */
  steering: "extension" | "native" | "none";
  logout: boolean;
  authStatus: boolean;
  quota?: boolean;
}

export interface AcpAuthMethod extends HarnessAuthMethod {
  /** terminal only: appended to the agent's own launch args. */
  args?: string[];
  env?: Record<string, string>;
}

/**
 * The agent's answer to auth/status (RFD get-auth-state; AuthState in
 * dist/v1/unstable/schema/types.gen.d.ts:2483 and dist/v2/unstable/schema/types.gen.d.ts:2943).
 * Values the client does not recognize are read as unknown, as the RFD requires.
 */
export const acpAuthStates = [
  "authenticated",
  "unauthenticated",
  "not_required",
  "unknown",
] as const;
export type AcpAuthState = (typeof acpAuthStates)[number];

export interface AcpAuthStatus {
  state: AcpAuthState;
  accounts?: HarnessAuthAccount[];
}

export interface AcpUrlRequest {
  elicitationId: string;
  url: string;
  message: string;
}
export type AcpUrlResponse = { action: "accept" } | { action: "decline" } | { action: "cancel" };

export function acpAuthState(state: string): AcpAuthState {
  return acpAuthStates.find((known) => known === state) ?? "unknown";
}

export interface AcpConfigSelectValue {
  value: string;
  name: string;
  description?: string;
}

export interface AcpConfigOption {
  id: string;
  name: string;
  category?: string;
  currentValue: string | boolean;
  type: "select" | "boolean";
  values: AcpConfigSelectValue[];
}

export interface AcpPeer {
  readonly launch: AcpLaunch;
  readonly protocolVersion: AcpProtocolVersion;
  readonly agentInfo?: { name: string; version: string };
  readonly capabilities: AcpPeerCapabilities;
  readonly authMethods: AcpAuthMethod[];
  probeConfigOptions(cwd: string, signal: AbortSignal): Lifecycle<AcpConfigOption[]>;
  probeQuota?(cwd: string, signal: AbortSignal): Lifecycle<QuotaSnapshot>;
  /** auth/status. Needs capabilities.authStatus. */
  authStatus(signal: AbortSignal): Lifecycle<AcpAuthStatus>;
  /** session/status. Needs capabilities.sessionStatus; does not attach to the session. */
  sessionStatus(sessionId: string, signal: AbortSignal): Lifecycle<HarnessSessionStatus>;
  authenticate(methodId: string, signal: AbortSignal): Lifecycle<void>;
  logout(signal: AbortSignal): Lifecycle<void>;
  close(): Effect.Effect<void>;
}

export const acpAuthRequired = "native-auth-required" satisfies HarnessErrorCode;

export interface AcpConnectOptions {
  log?: AcpDiagnosticLog;
  launch: AcpLaunch;
  prefixChannel: AcpPrefixChannel;
  prefix: string;
  resumeId?: string;
  /** Explicit ACP v2 history resynchronization; ordinary resumes do not replay. */
  replayFrom?: "start";
  launchEnvironment?: Record<string, string>;
  context: AdapterContext;
}

export type OpenAcpPeer = (
  launch: AcpLaunch,
  options: {
    cwd: string;
    signal: AbortSignal;
    log?: AcpDiagnosticLog;
    onUrl?: (request: AcpUrlRequest, signal: AbortSignal) => Promise<AcpUrlResponse>;
    onUrlComplete?: (elicitationId: string) => void;
  },
) => Lifecycle<AcpPeer>;
