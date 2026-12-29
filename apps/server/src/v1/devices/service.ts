import type {
  ApprovePairingInput,
  CreatePairingInput,
  LocalPairDeviceInput,
  UpdateDeviceCapabilitiesInput,
} from "@substrate/contracts/device-api";
import { createDevicePlatformRepository, type Database } from "@substrate/database/trusted";

import type { CommittedPublisher } from "../../shared/committed";
import { admit } from "../../shared/rate-limit/admission";
import type { RateLimiter } from "../../shared/rate-limit/types";
import { deviceBearerToken, deviceRuntimeEpoch } from "../../shared/scope/device-bearer";
import { ServiceError, serviceResult } from "../../shared/service-result";
import { createConnectGrantSigner } from "./connect-grant";
import { DeviceRelayHub } from "./relay/hub";

export function createDeviceService(deps: {
  db: Database;
  publish: CommittedPublisher;
  rateLimiter: RateLimiter;
  deviceGrantSecret: string;
  relayHub?: DeviceRelayHub;
}) {
  const relayHub = deps.relayHub ?? new DeviceRelayHub();
  const repository = createDevicePlatformRepository(deps.db);
  const signer = createConnectGrantSigner(deps.deviceGrantSecret);
  async function publicAdmission(ip: string | null) {
    await admit(
      deps.rateLimiter,
      { name: "device-pairing", kind: "window", capacity: 30, windowSeconds: 60 },
      [ip ?? "unknown"],
    );
  }
  async function principal(headers: Headers) {
    const token = deviceBearerToken(headers);
    if (!token) throw new ServiceError("UNAUTHENTICATED", "A device credential is required.");
    const device = await repository.authenticate(token);
    const epoch = deviceRuntimeEpoch(headers);
    if (epoch !== device.runtimeEpoch)
      throw new ServiceError("FORBIDDEN", "The device runtime has changed.");
    return device;
  }
  return {
    relayHub,
    tunnel: (headers: Headers) =>
      serviceResult(async () => {
        const generation = relayHub.generation;
        const device = await principal(headers);
        if (deviceRuntimeEpoch(headers) !== device.runtimeEpoch)
          throw new ServiceError("FORBIDDEN", "A matching runtime epoch is required.");
        return {
          deviceId: device.id,
          runtimeEpoch: device.runtimeEpoch,
          generation,
          expiresAt: device.accessExpiresAt.getTime(),
        };
      }),
    relay: (userId: string, id: string) =>
      serviceResult(async () => {
        const device = await repository.owned(userId, id);
        if (device.revokedAt) throw new ServiceError("FORBIDDEN", "The device has been revoked.");
        return { runtimeEpoch: device.runtimeEpoch };
      }),
    createPairing: (input: CreatePairingInput, ip: string | null) =>
      serviceResult(async () => {
        await publicAdmission(ip);
        return repository.createPairing(input);
      }),
    exchange: (id: string, deviceCode: string, ip: string | null) =>
      serviceResult(async () => {
        await publicAdmission(ip);
        return {
          ...(await repository.exchangePairing(id, deviceCode)),
          connectGrantPublicKey: signer.publicKey,
        };
      }),
    refresh: (token: string, ip: string | null) =>
      serviceResult(async () => {
        await publicAdmission(ip);
        return {
          ...(await repository.refresh(token, (deviceId) => relayHub.invalidate(deviceId))),
          connectGrantPublicKey: signer.publicKey,
        };
      }),
    list: (userId: string) =>
      serviceResult(async () => {
        const devices = await repository.list(userId);
        const connected = await relayHub.connectedDevices(
          devices.map((device) => ({
            deviceId: device.deviceId,
            runtimeEpoch: device.runtimeEpoch,
          })),
        );
        return devices.map((device) => ({
          ...device,
          relayConnected: connected.has(device.deviceId),
        }));
      }),
    lookup: (userId: string, code: string) =>
      serviceResult(() => repository.lookupPairing(code, userId)),
    approve: (userId: string, id: string, input: ApprovePairingInput) =>
      serviceResult(async () => {
        const committed = await repository.approvePairing(userId, id, input);
        relayHub.invalidate(committed.result.deviceId);
        return deps.publish(committed);
      }),
    reject: (userId: string, id: string) =>
      serviceResult(async () => {
        await repository.rejectPairing(userId, id);
        return {};
      }),
    localPair: (userId: string, input: LocalPairDeviceInput) =>
      serviceResult(async () => {
        const committed = await repository.localPair(userId, input);
        relayHub.invalidate(committed.result.deviceId);
        return { ...(await deps.publish(committed)), connectGrantPublicKey: signer.publicKey };
      }),
    organizations: (userId: string, id: string, organizationIds: string[]) =>
      serviceResult(async () => {
        const committed = await repository.replaceOrganizations(userId, id, organizationIds);
        relayHub.invalidate(id);
        await deps.publish(committed);
        return {};
      }),
    rename: (userId: string, id: string, customName: string | null) =>
      serviceResult(async () => deps.publish(await repository.rename(userId, id, customName))),
    revoke: (userId: string, id: string) =>
      serviceResult(async () => {
        const committed = await repository.revoke(userId, id);
        relayHub.invalidate(id);
        await deps.publish(committed);
        return {};
      }),
    me: (headers: Headers) =>
      serviceResult(async () => {
        const device = await principal(headers);
        const views = await repository.list(device.userId);
        return {
          ...views.find((view) => view.deviceId === device.id)!,
          relayConnected: await relayHub.isConnected(device.id, device.runtimeEpoch),
        };
      }),
    capabilities: (headers: Headers, input: UpdateDeviceCapabilitiesInput) =>
      serviceResult(async () => {
        const device = await principal(headers);
        await deps.publish(
          await repository.capabilities(device.userId, device.id, input, device.runtimeEpoch),
        );
        return {};
      }),
    connectGrant: (
      userId: string,
      id: string,
      input: { clientPublicKeyThumbprint: string; organizationIds: string[] },
    ) =>
      serviceResult(async () => {
        const device = await repository.owned(userId, id);
        if (device.revokedAt) throw new ServiceError("FORBIDDEN", "The device has been revoked.");
        const granted = await repository.organizations(id);
        if (input.organizationIds.some((org) => !granted.includes(org)))
          throw new ServiceError("FORBIDDEN", "The device is not authorized for this workspace.");
        return signer.issue({ userId, deviceId: id, runtimeEpoch: device.runtimeEpoch, ...input });
      }),
  };
}
export type DeviceService = ReturnType<typeof createDeviceService>;
