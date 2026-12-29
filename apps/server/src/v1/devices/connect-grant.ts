import {
  deviceConnectGrantClaims,
  deviceConnectGrantPublicKey,
  type DeviceConnectGrantClaims,
  type DeviceConnectGrantPublicKey,
} from "@substrate/contracts/device-api";

import { createHash, createPrivateKey, createPublicKey, sign, verify } from "node:crypto";

/** Stable Ed25519 key derived with domain separation from the server's configured secret. */
export function createConnectGrantSigner(secret: string, now = () => Date.now()) {
  const seed = createHash("sha256")
    .update("substrate/device-connect-grant/v1\0")
    .update(secret)
    .digest();
  const key = createPrivateKey({
    key: Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), seed]),
    format: "der",
    type: "pkcs8",
  });
  const publicKey = createPublicKey(key);
  const verificationKey = deviceConnectGrantPublicKey.parse(publicKey.export({ format: "jwk" }));
  return {
    publicKey: verificationKey,
    consume: createConnectGrantVerifier(verificationKey, now),
    issue(input: Omit<DeviceConnectGrantClaims, "version" | "jti" | "issuedAt" | "expiresAt">) {
      const issuedAt = Math.floor(now() / 1000);
      const claims = deviceConnectGrantClaims.parse({
        ...input,
        version: 1,
        jti: crypto.randomUUID(),
        issuedAt,
        expiresAt: issuedAt + 60,
      });
      const header = Buffer.from(
        JSON.stringify({ alg: "EdDSA", typ: "substrate-device-connect+jwt" }),
      ).toString("base64url");
      const payload = Buffer.from(JSON.stringify(claims)).toString("base64url");
      const message = `${header}.${payload}`;
      return {
        grant: `${message}.${sign(null, Buffer.from(message), key).toString("base64url")}`,
        expiresAt: new Date(claims.expiresAt * 1000).toISOString(),
      };
    },
  };
}

/** Public-key-only verification. The device supplies persistent, atomic JTI consumption. */
export function createConnectGrantVerifier(
  key: DeviceConnectGrantPublicKey,
  now = () => Date.now(),
) {
  const publicKey = createPublicKey({ key, format: "jwk" });
  return async function consume(
    grant: string,
    binding: Pick<
      DeviceConnectGrantClaims,
      "userId" | "deviceId" | "clientPublicKeyThumbprint" | "runtimeEpoch"
    >,
    consumeOnce: (jti: string, expiresAt: number) => Promise<boolean>,
  ) {
    const parts = grant.split(".");
    if (parts.length !== 3) return null;
    const [header, payload, signature] = parts;
    if (!header || !payload || !signature) return null;
    if (
      !verify(
        null,
        Buffer.from(`${header}.${payload}`),
        publicKey,
        Buffer.from(signature, "base64url"),
      )
    )
      return null;
    let claims: DeviceConnectGrantClaims;
    try {
      const metadata: unknown = JSON.parse(Buffer.from(header, "base64url").toString());
      if (
        JSON.stringify(metadata) !==
        JSON.stringify({ alg: "EdDSA", typ: "substrate-device-connect+jwt" })
      )
        return null;
      claims = deviceConnectGrantClaims.parse(
        JSON.parse(Buffer.from(payload, "base64url").toString()),
      );
    } catch {
      return null;
    }
    const at = Math.floor(now() / 1000);
    const expired =
      claims.issuedAt > at || claims.expiresAt <= at || claims.expiresAt - claims.issuedAt > 60;
    const wrongPrincipal = claims.userId !== binding.userId || claims.deviceId !== binding.deviceId;
    const wrongRuntime =
      claims.clientPublicKeyThumbprint !== binding.clientPublicKeyThumbprint ||
      claims.runtimeEpoch !== binding.runtimeEpoch;
    if (expired || wrongPrincipal || wrongRuntime) return null;
    return (await consumeOnce(claims.jti, claims.expiresAt)) ? claims : null;
  };
}
