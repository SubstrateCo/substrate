export { createHarnessHost } from "./host.ts";
export { sessionKeepAliveMs } from "./limits.ts";
export type {
  ConnectNative,
  HarnessHostOptions,
  HostClock,
  RuntimeHarnessHost,
} from "./host/types.ts";
export type { AdapterContext, NativeAdapter } from "./adapters/types.ts";
export { diagnosticError, diagnosticLog } from "./acp/connection/diagnostics.ts";
