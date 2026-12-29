import type { HarnessAPI } from "@substrate/contracts/harness/ipc";

import { requireDevice } from "./runtime";

type DeviceHarness = Pick<
  HarnessAPI,
  | "listModels"
  | "readQuota"
  | "installHarness"
  | "readInstall"
  | "cancelInstall"
  | "signIn"
  | "readSignIn"
  | "sendSignInInput"
  | "cancelSignIn"
  | "signOut"
>;

export async function readDeviceHarnessStatus(
  organizationId: string,
  refresh = false,
  deviceId?: string,
) {
  const target = requireDevice(organizationId, deviceId);
  return target.connection.client.harnessStatus({ organizationId, refresh });
}

export function withDeviceHarness<T>(
  organizationId: string,
  fn: (harness: DeviceHarness) => Promise<T>,
  deviceId?: string,
  agentId?: string,
): Promise<T> {
  const target = requireDevice(organizationId, deviceId, agentId);
  const client = target.connection.client;
  return fn({
    listModels: (input) => client.harnessModels({ organizationId, ...input }),
    readQuota: (input) => client.harnessQuota({ organizationId, ...input }),
    installHarness: (input) => client.harnessInstall({ organizationId, ...input }),
    readInstall: (input) => client.harnessInstallRead({ organizationId, ...input }),
    cancelInstall: async (input) => {
      await client.harnessInstallCancel({ organizationId, ...input });
    },
    signIn: (input) => client.harnessSignIn({ organizationId, ...input }),
    readSignIn: (input) => client.harnessSignInRead({ organizationId, ...input }),
    sendSignInInput: async (input) => {
      await client.harnessSignInInput({ organizationId, ...input });
    },
    cancelSignIn: async (input) => {
      await client.harnessSignInCancel({ organizationId, ...input });
    },
    signOut: async (input) => {
      await client.harnessSignOut({ organizationId, ...input });
    },
  });
}

/** Native job reads already carry their session/job identity and must not resynchronize. */
export async function readDeviceInstall(
  organizationId: string,
  input: Parameters<HarnessAPI["readInstall"]>[0],
  deviceId?: string,
) {
  const target = requireDevice(organizationId, deviceId);
  return target.connection.client.harnessInstallRead({ organizationId, ...input });
}

export async function readDeviceSignIn(
  organizationId: string,
  input: Parameters<HarnessAPI["readSignIn"]>[0],
  deviceId?: string,
) {
  const target = requireDevice(organizationId, deviceId);
  return target.connection.client.harnessSignInRead({ organizationId, ...input });
}
