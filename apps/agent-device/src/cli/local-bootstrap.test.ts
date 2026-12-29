import { readPairing } from "../storage/state.ts";
import { pairingFixture, temporaryDirectory } from "../test-support.ts";
import { openFileVault } from "../vault/cipher.ts";
import { localBootstrap } from "./local-bootstrap.ts";
import { expect, test } from "bun:test";
import { Effect } from "effect";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";

test("desktop bootstrap keeps a stable identity and stores pairing in the daemon vault", async () => {
  const directory = await temporaryDirectory();
  try {
    const first = await Effect.runPromise(localBootstrap(directory.path));
    expect(first.deviceId).toBeNull();
    expect(first.publicKeyThumbprint).toHaveLength(43);
    const { state } = pairingFixture();
    const path = join(directory.path, "seed.json");
    await writeFile(path, JSON.stringify(state), { mode: 0o600 });
    const paired = await Effect.runPromise(localBootstrap(directory.path, path));
    expect(paired).toMatchObject({
      ...first,
      deviceId: state.credentials.deviceId,
      userId: state.userId,
      platformOrigin: state.platformOrigin,
    });
    const cipher = await openFileVault(directory.path);
    expect(await readPairing(directory.path, cipher)).toEqual(state);
  } finally {
    await directory.close();
  }
});
