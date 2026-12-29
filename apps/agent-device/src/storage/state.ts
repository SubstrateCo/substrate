import { deviceCredentialOutput } from "@substrate/contracts/device-api";

import type { SecretCipher } from "../vault/cipher.ts";
import { atomicWrite } from "./files.ts";
import { createHash, generateKeyPairSync } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";

export const identitySchema = z.object({
  installationId: z.uuid(),
  publicKey: z.string(),
  privateKey: z.string(),
  publicKeyThumbprint: z.string(),
});
export type Identity = z.infer<typeof identitySchema>;
export const pairedStateSchema = z.object({
  platformOrigin: z.url(),
  clientOrigins: z.array(z.url()).optional(),
  userId: z.string().min(1),
  credentials: deviceCredentialOutput,
});
export type PairedState = z.infer<typeof pairedStateSchema>;
export function accountKey(platformOrigin: string, userId: string) {
  return createHash("sha256")
    .update(JSON.stringify([new URL(platformOrigin).origin, userId]))
    .digest("hex");
}
export async function loadIdentity(directory: string, cipher: SecretCipher): Promise<Identity> {
  const path = join(directory, "identity.json");
  try {
    return identitySchema.parse(JSON.parse(cipher.decrypt(await readFile(path, "utf8"))));
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
  }
  const keys = generateKeyPairSync("ed25519");
  const jwk = keys.publicKey.export({ format: "jwk" });
  const identity = {
    installationId: crypto.randomUUID(),
    publicKey: keys.publicKey.export({ format: "pem", type: "spki" }).toString(),
    privateKey: keys.privateKey.export({ format: "pem", type: "pkcs8" }).toString(),
    publicKeyThumbprint: createHash("sha256")
      .update(JSON.stringify({ crv: "Ed25519", kty: "OKP", x: jwk.x }))
      .digest("base64url"),
  };
  await atomicWrite(path, cipher.encrypt(JSON.stringify(identity)));
  return identity;
}
export async function savePairing(directory: string, cipher: SecretCipher, state: PairedState) {
  await atomicWrite(
    join(directory, "pairing.json"),
    cipher.encrypt(JSON.stringify(pairedStateSchema.parse(state))),
  );
}
export async function readPairing(directory: string, cipher: SecretCipher) {
  return pairedStateSchema.parse(
    JSON.parse(cipher.decrypt(await readFile(join(directory, "pairing.json"), "utf8"))),
  );
}
