import type { DeviceConnectGrantPublicKey } from "@substrate/contracts/device-api";

import { DeviceClientError } from "./errors";
import { Effect } from "effect";

export interface DeviceClientIdentity {
  readonly keyPair: CryptoKeyPair;
  readonly publicKey: DeviceConnectGrantPublicKey;
  readonly clientPublicKeyThumbprint: string;
}

function base64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}

/** RFC 7638 canonical JWK thumbprint; the private key never leaves WebCrypto. */
export const generateClientIdentity = Effect.fn("DeviceClient.generateIdentity")(function* () {
  return yield* Effect.tryPromise({
    try: async () => {
      const keyPair = await crypto.subtle.generateKey("Ed25519", false, ["sign", "verify"]);
      const jwk = await crypto.subtle.exportKey("jwk", keyPair.publicKey);
      if (!jwk.x) throw new Error("Missing Ed25519 public key.");
      const publicKey: DeviceConnectGrantPublicKey = { crv: "Ed25519", kty: "OKP", x: jwk.x };
      const digest = await crypto.subtle.digest(
        "SHA-256",
        new TextEncoder().encode(JSON.stringify(publicKey)),
      );
      return { keyPair, publicKey, clientPublicKeyThumbprint: base64url(new Uint8Array(digest)) };
    },
    catch: () =>
      new DeviceClientError({
        code: "protocol",
        message: "This browser cannot create a secure device connection.",
      }),
  });
});
