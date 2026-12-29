import type { ApprovePairingInput, DeviceConnectGrantInput } from "@substrate/contracts/device-api";
import { readResult } from "@substrate/contracts/http-result";

import { api } from "../client";

export const listManagedDevices = (signal?: AbortSignal) =>
  readResult(api.devices.$get({}, { init: { signal } }));
export const renameDevice = (id: string, customName: string | null) =>
  readResult(api.devices[":id"].$patch({ param: { id }, json: { customName } }));
export const updateDeviceOrganizations = (id: string, organizationIds: string[]) =>
  readResult(api.devices[":id"].organizations.$patch({ param: { id }, json: { organizationIds } }));
export const revokeDevice = (id: string) =>
  readResult(api.devices[":id"].revoke.$post({ param: { id } }));
export const lookupDevicePairing = (userCode: string, signal?: AbortSignal) =>
  readResult(api.devices.pairings[":userCode"].$get({ param: { userCode } }, { init: { signal } }));
export const approveDevicePairing = (id: string, input: ApprovePairingInput) =>
  readResult(api.devices.pairings[":id"].approve.$post({ param: { id }, json: input }));
export const rejectDevicePairing = (id: string) =>
  readResult(api.devices.pairings[":id"].reject.$post({ param: { id } }));
export const mintDeviceConnectGrant = (
  id: string,
  input: DeviceConnectGrantInput,
  signal?: AbortSignal,
) =>
  readResult(
    api.devices[":id"]["connect-grant"].$post({ param: { id }, json: input }, { init: { signal } }),
  );
