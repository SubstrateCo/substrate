import type { HarnessKind } from "@substrate/contracts/harness-runtime";

import { antigravityAuth } from "../adapters/antigravity/auth.ts";
import { antigravityQuotaFailure } from "../adapters/antigravity/quota.ts";
import { antigravityRequests } from "../adapters/antigravity/requests.ts";
import { codexRequests } from "../adapters/codex/requests.ts";
import { standardAuth, type AcpAuthStrategy } from "./auth/strategy.ts";
import type { QuotaPolicy } from "./quota.ts";
import { standardRequests, type AcpRequestStrategy } from "./requests/strategy.ts";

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
    requests: codexRequests,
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
