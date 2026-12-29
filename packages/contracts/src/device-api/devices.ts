import { z } from "zod";

export const deviceApiVersion = 1;
export const runtimeEpochHeader = "X-Substrate-Runtime-Epoch";
export const deviceKind = z.enum(["desktop_bundled", "standalone_daemon"]);
export type DeviceKind = z.infer<typeof deviceKind>;
export const deviceCapabilities = z.strictObject({
  harnesses: z.array(z.string().min(1).max(100)).max(50),
  interfacePreview: z.boolean(),
  filesystemBrowse: z.boolean(),
});
export type DeviceCapabilities = z.infer<typeof deviceCapabilities>;
export const deviceDirectEndpoint = z.strictObject({
  url: z.url().refine((value) => {
    const url = URL.parse(value);
    return !!url && ["http:", "https:"].includes(url.protocol) && !url.username && !url.password;
  }),
  kind: z.enum(["loopback", "lan", "public"]),
});
export type DeviceDirectEndpoint = z.infer<typeof deviceDirectEndpoint>;
export const deviceDescriptor = z.strictObject({
  deviceId: z.uuid(),
  protocolVersion: z.number().int().positive(),
  runtimeVersion: z.string().min(1).max(100),
  name: z.string().trim().min(1).max(200),
  platform: z.string().min(1).max(40),
  deviceKind,
  capabilities: deviceCapabilities,
  ready: z.boolean(),
});
export type DeviceDescriptor = z.infer<typeof deviceDescriptor>;
const organizationIds = z
  .array(z.string().min(1).max(200))
  .max(100)
  .refine((ids) => new Set(ids).size === ids.length, "Duplicate organizations.");
export const createPairingInput = deviceDescriptor.omit({ deviceId: true, ready: true }).extend({
  installationId: z.uuid(),
  publicKeyThumbprint: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
});
export const createPairingOutput = z.strictObject({
  pairingId: z.uuid(),
  userCode: z.string(),
  deviceCode: z.string(),
  expiresAt: z.iso.datetime(),
  intervalSeconds: z.number().int().positive(),
});
export const exchangePairingInput = z.strictObject({ deviceCode: z.string().min(32).max(200) });
export const deviceConnectGrantPublicKey = z.strictObject({
  kty: z.literal("OKP"),
  crv: z.literal("Ed25519"),
  x: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
});
export type DeviceConnectGrantPublicKey = z.infer<typeof deviceConnectGrantPublicKey>;
export const deviceCredentialOutput = z.strictObject({
  userId: z.string().min(1),
  deviceId: z.uuid(),
  deviceAccessToken: z.string(),
  deviceRefreshToken: z.string(),
  accessExpiresAt: z.iso.datetime(),
  refreshExpiresAt: z.iso.datetime(),
  runtimeEpoch: z.number().int().positive(),
  organizationIds,
  /** Pin this server key during authenticated pairing; direct devices need no signing secret. */
  connectGrantPublicKey: deviceConnectGrantPublicKey,
});
export { deviceCredentialOutput as exchangePairingOutput };
export const approvePairingInput = z.strictObject({
  organizationIds,
  name: z.string().trim().min(1).max(200).optional(),
  adoptAgentsFromDeviceId: z.uuid().optional(),
});
export const localPairDeviceInput = createPairingInput.extend({
  deviceKind: z.literal("desktop_bundled"),
  organizationIds,
  customName: z.string().trim().min(1).max(200).optional(),
  adoptAgentsFromDeviceId: z.uuid().optional(),
});
export { deviceCredentialOutput as localPairDeviceOutput };
export const refreshDeviceCredentialInput = z.strictObject({
  deviceRefreshToken: z.string().min(32).max(200),
});
export { deviceCredentialOutput as refreshDeviceCredentialOutput };
export const updateDeviceNameInput = z.strictObject({
  customName: z.string().trim().min(1).max(200).nullable(),
});
export const updateDeviceOrganizationsInput = z.strictObject({ organizationIds });
export const updateDeviceCapabilitiesInput = z.strictObject({
  protocolVersion: z.number().int().positive(),
  runtimeVersion: z.string().min(1).max(100),
  capabilities: deviceCapabilities,
  directEndpoints: z.array(deviceDirectEndpoint).max(20),
});
export const deviceConnectGrantInput = z.strictObject({
  clientPublicKeyThumbprint: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  organizationIds,
});
export const deviceConnectGrantClaims = deviceConnectGrantInput.extend({
  version: z.literal(1),
  jti: z.uuid(),
  userId: z.string().min(1),
  deviceId: z.uuid(),
  runtimeEpoch: z.number().int().positive(),
  issuedAt: z.number().int(),
  expiresAt: z.number().int(),
});
export const deviceConnectGrantOutput = z.strictObject({
  grant: z.string(),
  expiresAt: z.iso.datetime(),
});
export const managedDeviceView = deviceDescriptor.omit({ ready: true }).extend({
  userId: z.string().min(1),
  reportedName: z.string().trim().min(1).max(200),
  customName: z.string().trim().min(1).max(200).nullable(),
  runtimeVersion: z.string().nullable(),
  online: z.boolean(),
  relayConnected: z.boolean().optional(),
  revokedAt: z.iso.datetime().nullable(),
  runtimeEpoch: z.number().int().positive(),
  organizationIds,
  directEndpoints: z.array(deviceDirectEndpoint),
  endpointsObservedAt: z.iso.datetime().nullable(),
});
export type ManagedDeviceView = z.infer<typeof managedDeviceView>;
export type CreatePairingInput = z.infer<typeof createPairingInput>;
export type ApprovePairingInput = z.infer<typeof approvePairingInput>;
export type LocalPairDeviceInput = z.infer<typeof localPairDeviceInput>;
export type UpdateDeviceCapabilitiesInput = z.infer<typeof updateDeviceCapabilitiesInput>;
export type DeviceConnectGrantClaims = z.infer<typeof deviceConnectGrantClaims>;
export type CreatePairingOutput = z.infer<typeof createPairingOutput>;
export type ExchangePairingInput = z.infer<typeof exchangePairingInput>;
export type ExchangePairingOutput = z.infer<typeof deviceCredentialOutput>;
export type DeviceCredentialOutput = z.infer<typeof deviceCredentialOutput>;
export type LocalPairDeviceOutput = z.infer<typeof deviceCredentialOutput>;
export type RefreshDeviceCredentialInput = z.infer<typeof refreshDeviceCredentialInput>;
export type RefreshDeviceCredentialOutput = z.infer<typeof deviceCredentialOutput>;
export type UpdateDeviceNameInput = z.infer<typeof updateDeviceNameInput>;
export type UpdateDeviceOrganizationsInput = z.infer<typeof updateDeviceOrganizationsInput>;
export type DeviceConnectGrantInput = z.infer<typeof deviceConnectGrantInput>;
export type DeviceConnectGrantOutput = z.infer<typeof deviceConnectGrantOutput>;
