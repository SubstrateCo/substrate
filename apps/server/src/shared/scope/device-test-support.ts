import type { ScopeDependencies } from "./scope";

export const deviceAccessToken = `sda_${"a".repeat(43)}`;
export const deviceAuthHeaders = {
  authorization: `Bearer ${deviceAccessToken}`,
  "x-substrate-runtime-epoch": "1",
};
export function devicePrincipal(
  installationId: string,
  userId = "user-1",
): Awaited<ReturnType<NonNullable<ScopeDependencies["repositories"]["authenticateDevice"]>>> {
  return {
    id: "6c55daf4-e2eb-4644-8be7-6cb3bbca84fd",
    userId,
    installationId,
    name: "Test device",
    customName: null,
    platform: "linux",
    deviceKind: "standalone_daemon",
    revokedAt: null,
    protocolVersion: 1,
    runtimeVersion: "test",
    runtimeEpoch: 1,
    publicKeyThumbprint: "a".repeat(43),
    capabilities: { harnesses: ["codex"], filesystemBrowse: true, interfacePreview: false },
    directEndpoints: [],
    endpointsObservedAt: null,
    backgroundPaused: false,
    oneTaskAtATime: false,
    automaticFullAt: null,
    createdAt: new Date(),
    lastSeenAt: new Date(),
    accessExpiresAt: new Date(Date.now() + 60_000),
  };
}
