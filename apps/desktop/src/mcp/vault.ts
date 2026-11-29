import type { SafeStorage } from "electron";

/** Encrypts MCP secrets before they reach the local database. */
export interface SecretCipher {
  encrypt(plaintext: string): string;
  decrypt(ciphertext: string): string;
}

class VaultUnavailable extends Error {
  constructor() {
    super(
      "This computer has no secure storage for secrets, so Substrate can't save keys or sign-ins. Set up the system keyring and try again.",
    );
    this.name = "VaultUnavailable";
  }
}

/**
 * Electron safeStorage: DPAPI on Windows, the Keychain on macOS, and the Secret Service or
 * KWallet on Linux. Linux without a keyring falls back to a fixed key, which is not secure, so
 * the vault refuses to work there instead.
 */
export function safeStorageCipher(
  storage: Pick<
    SafeStorage,
    "isEncryptionAvailable" | "encryptString" | "decryptString" | "getSelectedStorageBackend"
  >,
  platform = process.platform,
): SecretCipher {
  const ready = () =>
    storage.isEncryptionAvailable() &&
    (platform !== "linux" || storage.getSelectedStorageBackend() !== "basic_text");
  return {
    encrypt(plaintext) {
      if (!ready()) throw new VaultUnavailable();
      return storage.encryptString(plaintext).toString("base64");
    },
    decrypt(ciphertext) {
      if (!ready()) throw new VaultUnavailable();
      return storage.decryptString(Buffer.from(ciphertext, "base64"));
    },
  };
}
