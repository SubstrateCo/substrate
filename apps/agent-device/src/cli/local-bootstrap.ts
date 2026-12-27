import { StorageError } from "../errors.ts";
import { acquireDataLock } from "../storage/lock.ts";
import { loadIdentity, pairedStateSchema, readPairing, savePairing } from "../storage/state.ts";
import { openFileVault } from "../vault/cipher.ts";
import { Effect } from "effect";
import { readFile } from "node:fs/promises";

/** The desktop never imports the vault or execution runtime. Secrets cross a private file only. */
export const localBootstrap = Effect.fn("device.localBootstrap")(function* (
  directory: string,
  pairingFile?: string,
) {
  yield* acquireDataLock(directory);
  return yield* Effect.tryPromise({
    try: async () => {
      const cipher = await openFileVault(directory);
      const identity = await loadIdentity(directory, cipher);
      if (pairingFile) {
        const state = pairedStateSchema.parse(JSON.parse(await readFile(pairingFile, "utf8")));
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
