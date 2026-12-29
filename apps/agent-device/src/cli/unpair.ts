import { StorageError } from "../errors.ts";
import { acquireDataLock } from "../storage/lock.ts";
import { readPairing } from "../storage/state.ts";
import { openFileVault } from "../vault/cipher.ts";
import { Console, Effect } from "effect";
import { rm } from "node:fs/promises";
import { join } from "node:path";

export const unpairDevice = Effect.fn("device.unpair")(function* (directory: string) {
  const io = <A>(task: () => Promise<A>) =>
    Effect.tryPromise({ try: task, catch: (cause) => new StorageError({ cause }) });
  yield* acquireDataLock(directory);
  const cipher = yield* io(() => openFileVault(directory));
  const state = yield* io(() => readPairing(directory, cipher));
  // Device credentials cannot invoke owner revoke. Remove local authority and rotate the installation.
  yield* io(() => rm(join(directory, "pairing.json")));
  yield* io(() => rm(join(directory, "identity.json"), { force: true }));
  yield* Console.log(
    `Unpaired device ${state.credentials.deviceId}. Revoke it in workspace device settings to end platform access.`,
  );
});
