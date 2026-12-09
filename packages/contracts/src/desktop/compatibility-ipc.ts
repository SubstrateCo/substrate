import { compatibilityPolicySchema } from "../compatibility.ts";
import type { BridgeAPI } from "./ipc.ts";
import { z } from "zod";

export const channel = "substrate:compatibility";
export const statusChannel = "substrate:compatibility:status";
export const desktopCompatibilityStateSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("unknown") }),
  z.object({ status: z.literal("unreachable") }),
  z.object({ status: z.literal("compatible"), policy: compatibilityPolicySchema }),
  z.object({ status: z.literal("blocked"), policy: compatibilityPolicySchema }),
]);
export type DesktopCompatibilityState = z.infer<typeof desktopCompatibilityStateSchema>;
export const methods = {
  get: { input: z.undefined(), output: desktopCompatibilityStateSchema },
  check: { input: z.undefined(), output: desktopCompatibilityStateSchema },
  /** A renderer can stop local work, but only an authoritative check can release the block. */
  reportIncompatible: { input: compatibilityPolicySchema, output: desktopCompatibilityStateSchema },
};
export type DesktopCompatibilityAPI = BridgeAPI<typeof methods> & {
  onChange(callback: (state: DesktopCompatibilityState) => void): () => void;
};
