import { StorageError } from "../errors.ts";
import { importLegacyAccount } from "../storage/legacy-import.ts";
import { acquireDataLock } from "../storage/lock.ts";
import { loadIdentity, pairedStateSchema, readPairing, savePairing } from "../storage/state.ts";
import { openFileVault } from "../vault/cipher.ts";
import { legacySecretExchange } from "./legacy-secrets.ts";
import { Effect } from "effect";
import { readFile } from "node:fs/promises";
import { z } from "zod";

const pairingInput = pairedStateSchema.extend({ legacyAccountDirectory: z.string().optional() });

/** The desktop never imports the vault or execution runtime. Secrets cross a private file only. */
export const localBootstrap = Effect.fn("device.localBootstrap")(function* (
  directory: string,
  pairingFile?: string,
  decryptLegacy?: (ciphertext: string) => Promise<string>,
) {
  yield* acquireDataLock(directory);
  return yield* Effect.tryPromise({
    try: async () => {
      const cipher = await openFileVault(directory);
      const identity = await loadIdentity(directory, cipher);
      if (pairingFile) {
        const input = pairingInput.parse(JSON.parse(await readFile(pairingFile, "utf8")));
        const { legacyAccountDirectory, ...state } = input;
        if (legacyAccountDirectory !== undefined) {
          const exchange = decryptLegacy ? undefined : legacySecretExchange();
          try {
            await importLegacyAccount({
              dataDirectory: directory,
              legacyAccountDirectory,
              state,
              cipher,
              decrypt: decryptLegacy ?? exchange!.decrypt,
            });
          } finally {
            exchange?.close();
          }
        }
        await savePairing(directory, cipher, state);
      }
      const paired = await readPairing(directory, cipher).catch((error) => {
        if (error instanceof Error && "code" in error && error.code === "ENOENT") return null;
        throw error;
      });
      return {
        installationId: identity.installationId,
        publicKeyThumbprint: identity.publicKeyThumbprint,
        deviceId: paired?.credentials.deviceId ?? null,
        userId: paired?.userId ?? null,
        platformOrigin: paired?.platformOrigin ?? null,
      };
    },
    catch: (cause) => new StorageError({ cause }),
  });
}, Effect.scoped);
