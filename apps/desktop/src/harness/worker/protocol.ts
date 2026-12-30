import type { IpcValue } from "@substrate/contracts/desktop/ipc";
import type { HarnessConfiguration, HarnessErrorCode } from "@substrate/contracts/harness-runtime";
import type { RuntimeHarnessHost } from "@substrate/harness-runtime";

type HostMethods = Omit<RuntimeHarnessHost, "subscribe" | "scanSkillPackages"> & {
  scanSkillPackages(
    scope: Parameters<RuntimeHarnessHost["scanSkillPackages"]>[0] & { scheduled?: boolean },
  ): ReturnType<RuntimeHarnessHost["scanSkillPackages"]>;
};
export type HarnessWorkerMethod = Exclude<keyof HostMethods, "dispose">;

type HostCall = {
  [Method in HarnessWorkerMethod]: { method: Method; value: Parameters<HostMethods[Method]>[0] };
}[HarnessWorkerMethod];

export type HarnessWorkerCall =
  | { method: "initialize"; value: string; resume?: HarnessConfiguration[] }
  | { method: "dispose"; value?: undefined }
  | HostCall;

export function hostCall<Method extends HarnessWorkerMethod>(
  method: Method,
  ...[value]: Parameters<HostMethods[Method]>
): HostCall {
  // SAFETY: The signature pairs each method with its argument, but TS loses that link here.
  return { method, value } as HostCall;
}

export type HarnessWorkerRequest = { id: number; workerId: string } & HarnessWorkerCall;

export type HarnessWorkerResult = Awaited<ReturnType<HostMethods[keyof HostMethods]>>;

export class HarnessWorkerError extends Error {
  readonly code: HarnessErrorCode;
  constructor(code: HarnessErrorCode) {
    super("Harness operation failed.");
    this.name = "HarnessWorkerError";
    this.code = code;
  }
}

export interface HarnessWorker {
  request<Method extends HarnessWorkerMethod>(
    method: Method,
    ...args: Parameters<HostMethods[Method]>
  ): Promise<IpcValue>;
  dispose(): void;
}
