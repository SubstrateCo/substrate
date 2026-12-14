import { cacheDomains } from "../workspace-cache.ts";
import type { BridgeAPI } from "./ipc.ts";
import { z } from "zod";

export const channel = "substrate:workspace-cache";
const domain = z.enum(cacheDomains);
const workspace = z.strictObject({ organizationId: z.string().min(1).max(256) });
export const methods = {
  stats: {
    input: workspace,
    output: z.object({
      messaging: z.int().nonnegative(),
      projects: z.int().nonnegative(),
      available: z.boolean(),
    }),
  },
  clear: { input: workspace.extend({ domain: domain.optional() }) },
  clearMedia: { input: z.undefined() },
  recover: { input: z.undefined() },
};
export type WorkspaceCacheAPI = BridgeAPI<typeof methods>;
