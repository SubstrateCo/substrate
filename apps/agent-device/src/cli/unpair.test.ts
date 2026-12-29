import { loadIdentity, savePairing } from "../storage/state.ts";
import { pairingFixture, temporaryDirectory } from "../test-support.ts";
import { openFileVault } from "../vault/cipher.ts";
import { unpairDevice } from "./unpair.ts";
import { expect, test } from "bun:test";
import { Effect } from "effect";
import { join } from "node:path";

test("unpair clears local authority and creates a new installation identity for re-pairing", async () => {
  const directory = await temporaryDirectory();
  try {
    const cipher = await openFileVault(directory.path);
    const original = await loadIdentity(directory.path, cipher);
    await savePairing(directory.path, cipher, pairingFixture().state);
    await Effect.runPromise(Effect.scoped(unpairDevice(directory.path)));
    expect(await Bun.file(join(directory.path, "pairing.json")).exists()).toBe(false);
    const fresh = await loadIdentity(directory.path, cipher);
    expect(fresh.installationId).not.toBe(original.installationId);
    expect(fresh.publicKeyThumbprint).not.toBe(original.publicKeyThumbprint);
  } finally {
    await directory.close();
  }
});
