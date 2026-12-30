import {
  canReadAntigravityQuota,
  makeAntigravityQuotaRefresh,
} from "../adapters/antigravity/quota.ts";
import type { AcpLaunch } from "./api.ts";
import { acpProfiles } from "./profiles.ts";

export type UsageCommand = (launch: AcpLaunch, signal: AbortSignal) => Promise<string>;

// Keep native CLI dependencies out of the portable ACP profiles.
const providers = {
  antigravity: { available: canReadAntigravityQuota, start: makeAntigravityQuotaRefresh },
};

export function quotaFallback(launch: AcpLaunch, env = process.env) {
  const key = acpProfiles[launch.harness].quota.cliUsage;
  if (!key) return;
  const provider = providers[key];
  return provider.available(launch, env) ? provider.start : undefined;
}
