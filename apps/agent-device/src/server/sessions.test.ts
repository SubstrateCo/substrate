import { persistentReplayStore } from "../storage/replay.ts";
import { pairingFixture, temporaryDirectory } from "../test-support.ts";
import { createClientSessions } from "./sessions.ts";
import { expect, test } from "bun:test";
import { rejects } from "node:assert/strict";

test("signed connect grants reject replay across restarts, wrong principal, key, device, epoch and scopes", async () => {
  const directory = await temporaryDirectory();
  const fixture = pairingFixture();
  const create = () => {
    const replay = persistentReplayStore(directory.path);
    return createClientSessions({
      state: () => fixture.state,
      active: () => true,
      consume: (jti, expiresAt) => replay.consume(jti, expiresAt),
    });
  };
  let sessions = create();
  const redeem = (grant: string) =>
    sessions.redeem({
      kind: "connect-grant",
      grant,
      clientPublicKeyThumbprint: fixture.thumbprint,
    });
  try {
    for (const claims of [
      { deviceId: crypto.randomUUID() },
      { userId: "other" },
      { runtimeEpoch: 2 },
      { organizationIds: ["org-other"] },
      { clientPublicKeyThumbprint: "z".repeat(43) },
      { expiresAt: 0 },
    ])
      await rejects(redeem(fixture.issue(claims)));
    await rejects(redeem(fixture.issue() + "tampered"));
    const grant = fixture.issue();
    const concurrent = await Promise.allSettled([redeem(grant), redeem(grant)]);
    expect(concurrent.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    sessions.revokeAll();
    sessions = create();
    await rejects(redeem(grant), /already consumed/);
  } finally {
    sessions.revokeAll();
    await directory.close();
  }
});
test("runtime epoch changes revoke session authority", async () => {
  const { state, issue, thumbprint } = pairingFixture();
  const sessions = createClientSessions({
    state: () => state,
    active: () => true,
    consume: async () => true,
  });
  try {
    const { token } = await sessions.redeem({
      kind: "connect-grant",
      grant: issue(),
      clientPublicKeyThumbprint: thumbprint,
    });
    const session = sessions.authenticate(`Bearer ${token}`)!;
    state.credentials.runtimeEpoch++;
    expect(sessions.authenticate(`Bearer ${token}`)).toBeNull();
    expect(session.abort.signal.aborted).toBe(true);
  } finally {
    sessions.revokeAll();
  }
});
