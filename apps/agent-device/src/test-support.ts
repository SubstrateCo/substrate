import type { DeviceConnectGrantClaims } from "@substrate/contracts/device-api";

import type { PairedState } from "./storage/state.ts";
import { generateKeyPairSync, sign } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

export async function temporaryDirectory() {
  const path = await mkdtemp(join(tmpdir(), "substrate-device-test-"));
  return { path, close: () => rm(path, { recursive: true, force: true }) };
}
export function pairingFixture() {
  const keys = generateKeyPairSync("ed25519");
  const jwk = keys.publicKey.export({ format: "jwk" });
  const state: PairedState = {
    platformOrigin: "https://platform.example",
    userId: "user-a",
    credentials: {
      userId: "user-a",
      deviceId: crypto.randomUUID(),
      deviceAccessToken: "sda_" + "a".repeat(43),
      deviceRefreshToken: "sdr_" + "b".repeat(43),
      accessExpiresAt: new Date(Date.now() + 600_000).toISOString(),
      refreshExpiresAt: new Date(Date.now() + 86400_000).toISOString(),
      runtimeEpoch: 1,
      organizationIds: ["org-a", "org-b"],
      connectGrantPublicKey: { kty: "OKP", crv: "Ed25519", x: jwk.x! },
    },
  };
  const thumbprint = "c".repeat(43);
  const issue = (input: Partial<DeviceConnectGrantClaims> = {}) => {
    const now = Math.floor(Date.now() / 1000);
    const claims: DeviceConnectGrantClaims = {
      version: 1,
      jti: crypto.randomUUID(),
      userId: state.userId,
      deviceId: state.credentials.deviceId,
      runtimeEpoch: state.credentials.runtimeEpoch,
      organizationIds: ["org-a"],
      clientPublicKeyThumbprint: thumbprint,
      issuedAt: now,
      expiresAt: now + 60,
      ...input,
    };
    const header = Buffer.from(
      JSON.stringify({ alg: "EdDSA", typ: "substrate-device-connect+jwt" }),
    ).toString("base64url");
    const payload = Buffer.from(JSON.stringify(claims)).toString("base64url");
    const content = `${header}.${payload}`;
    return `${content}.${sign(null, Buffer.from(content), keys.privateKey).toString("base64url")}`;
  };
  return { state, thumbprint, issue };
}
