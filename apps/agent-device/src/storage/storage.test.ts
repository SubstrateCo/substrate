import { AgentWorkStore } from "@substrate/client-storage/agent-work";

import { pairingFixture, temporaryDirectory } from "../test-support.ts";
import { openFileVault } from "../vault/cipher.ts";
import { acquireDataLock } from "./lock.ts";
import { materializeMigrations } from "./migrations.ts";
import { accountKey, loadIdentity, readPairing, savePairing } from "./state.ts";
import { expect, test } from "bun:test";
import { Effect, Exit, Scope } from "effect";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

test("one writer owns a canonical data directory until its Scope closes", async () => {
  const directory = await temporaryDirectory();
  const scope = Scope.makeUnsafe();
  try {
    await Effect.runPromise(acquireDataLock(directory.path).pipe(Scope.provide(scope)));
    const duplicate = await Effect.runPromiseExit(Effect.scoped(acquireDataLock(directory.path)));
    expect(Exit.isFailure(duplicate)).toBe(true);
    await Effect.runPromise(Scope.close(scope, Exit.void));
    await Effect.runPromise(Effect.scoped(acquireDataLock(directory.path)));
  } finally {
    await Effect.runPromise(Scope.close(scope, Exit.void));
    await directory.close();
  }
});
test("origin and user jointly namespace storage, with encrypted durable identity and tokens", async () => {
  const directory = await temporaryDirectory();
  try {
    const aliceKey = accountKey("https://one.example", "alice");
    expect(accountKey("https://one.example/path", "alice")).toBe(aliceKey);
    expect(aliceKey).not.toBe(accountKey("https://two.example", "alice"));
    expect(aliceKey).not.toBe(accountKey("https://one.example", "bob"));
    const cipher = await openFileVault(directory.path);
    const identity = await loadIdentity(directory.path, cipher);
    expect(await loadIdentity(directory.path, await openFileVault(directory.path))).toEqual(
      identity,
    );
    const { state } = pairingFixture();
    await savePairing(directory.path, cipher, state);
    expect(await readPairing(directory.path, cipher)).toEqual(state);
    expect(await readFile(join(directory.path, "pairing.json"), "utf8")).not.toContain(
      state.credentials.deviceAccessToken,
    );
    expect(await readFile(join(directory.path, "identity.json"), "utf8")).not.toContain(
      identity.privateKey,
    );
  } finally {
    await directory.close();
  }
});
test("embedded migrations open the shared client-storage SQLite store without repository files", async () => {
  const directory = await temporaryDirectory();
  try {
    const path = await materializeMigrations(directory.path);
    const store = await AgentWorkStore.open(join(directory.path, "agent-work.sqlite"), path);
    try {
      expect(await store.workspaces.get("org-a", crypto.randomUUID())).toBeNull();
    } finally {
      store.close();
    }
  } finally {
    await directory.close();
  }
});
