import { symmetricDecrypt, symmetricEncrypt, type SecretConfig } from "better-auth/crypto";

/**
 * Seals third-party credentials the server must send again, such as a webhook's sender key. It
 * is the scheme that already protects calendar OAuth tokens (`encryptOAuthTokens`): Better Auth's
 * `symmetricEncrypt`, XChaCha20-Poly1305 with a random nonce per value, keyed by SHA-256 of a
 * server secret. A sealed value names its key version (`$ba$<version>$<hex>`), so a new secret can
 * be added while values sealed with an older one still open. The database stores only sealed
 * values; the secret stays in the server's environment.
 */
export interface SecretBox {
  seal(plaintext: string): Promise<string>;
  /** Throws when the value was changed, or sealed with a secret this box does not hold. */
  open(sealed: string): Promise<string>;
}

/**
 * `secrets` by version; `current` seals new values. The server passes `BETTER_AUTH_SECRET` as
 * version 1, the secret that also seals calendar tokens.
 */
export function createSecretBox(secrets: ReadonlyMap<number, string>, current: number): SecretBox {
  if (!secrets.has(current)) throw new Error(`Secret version ${current} is not configured.`);
  const key: SecretConfig = { keys: new Map(secrets), currentVersion: current };
  return {
    seal: (plaintext) => symmetricEncrypt({ key, data: plaintext }),
    open: (sealed) => symmetricDecrypt({ key, data: sealed }),
  };
}

/** The server's box: `BETTER_AUTH_SECRET` as version 1. */
export const serverSecretBox = (authSecret: string) =>
  createSecretBox(new Map([[1, authSecret]]), 1);
