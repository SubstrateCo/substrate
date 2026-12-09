import type {
  HarnessAuthAccount,
  HarnessAuthMethod,
  HarnessErrorCode,
  HarnessKind,
} from "@substrate/contracts/harness-runtime";

import type { AdapterContext, NativeAdapter } from "../adapters/types.ts";
import type { AcpDiagnosticLog } from "./connection/diagnostics.ts";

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
  additionalDirectories: boolean;
  systemPrompt: { append: boolean; override: boolean };
  mcp: { http: boolean; sse: boolean; stdio: boolean; acp: boolean };
  /** _meta.steering.supported (_session/steering) on v1, or native prompt-while-busy on v2. */
  steering: "extension" | "native" | "none";
  logout: boolean;
  authStatus: boolean;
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
export type AcpAuthState = "authenticated" | "unauthenticated" | "not_required" | "unknown";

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

const knownAuthStates: readonly AcpAuthState[] = [
  "authenticated",
  "unauthenticated",
  "not_required",
];

export function acpAuthState(state: string): AcpAuthState {
  return knownAuthStates.find((known) => known === state) ?? "unknown";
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
  probeConfigOptions(cwd: string, signal: AbortSignal): Promise<AcpConfigOption[]>;
  /** auth/status. Needs capabilities.authStatus. */
  authStatus(signal: AbortSignal): Promise<AcpAuthStatus>;
  authenticate(methodId: string, signal: AbortSignal): Promise<void>;
  logout(signal: AbortSignal): Promise<void>;
  close(): Promise<void>;
}

export const acpAuthRequired = "native-auth-required" satisfies HarnessErrorCode;

export interface AcpConnectOptions {
  log?: AcpDiagnosticLog;
  launch: AcpLaunch;
  prefixChannel: AcpPrefixChannel;
  prefix: string;
  resumeId?: string;
  launchEnvironment?: Record<string, string>;
  /** Enforced before any prompt. A missing or unconfirmed option fails closed. */
  requiredConfig?: { id: string; value: string }[];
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
) => Promise<AcpPeer>;
export type ConnectAcpAdapter = (options: AcpConnectOptions) => Promise<NativeAdapter>;
