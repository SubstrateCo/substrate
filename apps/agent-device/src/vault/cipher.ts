import { privateDirectory } from "../storage/files.ts";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { open, readFile, lstat, chmod } from "node:fs/promises";
import { join } from "node:path";

export interface SecretCipher {
  encrypt(plaintext: string): string;
  decrypt(ciphertext: string): string;
}

export function secretCipher(key: Buffer): SecretCipher {
  if (key.length !== 32) throw new Error("Vault key must be 32 bytes.");
  return {
    encrypt(plaintext) {
      const nonce = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", key, nonce);
      cipher.setAAD(Buffer.from("substrate-device-vault-v1"));
      const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
      return Buffer.concat([nonce, cipher.getAuthTag(), encrypted]).toString("base64url");
    },
    decrypt(ciphertext) {
      const data = Buffer.from(ciphertext, "base64url");
      if (data.length < 28) throw new Error("Invalid vault ciphertext.");
      const cipher = createDecipheriv("aes-256-gcm", key, data.subarray(0, 12));
      cipher.setAAD(Buffer.from("substrate-device-vault-v1"));
      cipher.setAuthTag(data.subarray(12, 28));
      return Buffer.concat([cipher.update(data.subarray(28)), cipher.final()]).toString("utf8");
    },
  };
}

export async function openFileVault(directory: string) {
  await privateDirectory(directory);
  const path = join(directory, "vault.key");
  try {
    const file = await open(path, "wx", 0o600);
    try {
      await file.writeFile(randomBytes(32));
      await file.sync();
    } finally {
      await file.close();
    }
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "EEXIST")) throw error;
  }
  if ((await lstat(path)).isSymbolicLink()) throw new Error("Vault key cannot be a symlink.");
  await chmod(path, 0o600);
  return secretCipher(await readFile(path));
}
