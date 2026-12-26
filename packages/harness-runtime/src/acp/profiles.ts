import type { HarnessKind } from "@substrate/contracts/harness-runtime";

import { antigravityAuth, standardAuth, type AcpAuthStrategy } from "./auth/strategy.ts";
import { antigravityQuotaFailure, type QuotaPolicy } from "./quota.ts";
import {
  antigravityRequests,
  standardRequests,
  type AcpRequestStrategy,
} from "./requests/strategy.ts";

export interface AcpProfile {
  requests: AcpRequestStrategy;
  auth: AcpAuthStrategy;
  sessionMode?: { from: string; to: string };
  usage: {
    cacheWritesIncludedInInput: boolean;
    reasoningIncludedInOutput: boolean;
  };
  quota: QuotaPolicy;
}

const standardAcpProfile: AcpProfile = {
  requests: standardRequests,
  auth: standardAuth,
  usage: {
    cacheWritesIncludedInInput: false,
    reasoningIncludedInOutput: true,
  },
  quota: {},
};

/** Peer differences only. Negotiated capabilities still gate protocol operations. */
export const acpProfiles: Record<HarnessKind, AcpProfile> = {
  claude: standardAcpProfile,
  codex: {
    ...standardAcpProfile,
    sessionMode: { from: "agent", to: "workspace-write" },
  },
  opencode: {
    ...standardAcpProfile,
    // OpenCode 2.5.1 acp/translate.ts sends visible output and reasoning separately.
    usage: { ...standardAcpProfile.usage, reasoningIncludedInOutput: false },
  },
  antigravity: {
    ...standardAcpProfile,
    requests: antigravityRequests,
    auth: antigravityAuth,
    usage: { ...standardAcpProfile.usage, cacheWritesIncludedInInput: true },
    quota: { providerErrors: antigravityQuotaFailure, cliUsage: "antigravity" },
  },
};
