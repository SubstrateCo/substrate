import { createConnectGrantSigner, createConnectGrantVerifier } from "./connect-grant";
import { expect, test } from "bun:test";

test("connect grants verify signatures, expiry, principal and key binding and consume once", async () => {
  let at = Date.now();
  const signer = createConnectGrantSigner("test-secret-with-at-least-32-characters", () => at);
  const consumeGrant = createConnectGrantVerifier(signer.publicKey, () => at);
  const binding = {
    userId: "owner",
    deviceId: crypto.randomUUID(),
    clientPublicKeyThumbprint: "a".repeat(43),
    runtimeEpoch: 1,
  };
  const used = new Set<string>();
  const consume = async (jti: string) => {
    if (used.has(jti)) return false;
    used.add(jti);
    return true;
  };
  const { grant } = signer.issue({ ...binding, organizationIds: ["org-a"] });
  expect(
    await consumeGrant(grant, { ...binding, deviceId: crypto.randomUUID() }, consume),
  ).toBeNull();
  expect(
    await signer.consume(grant, { ...binding, clientPublicKeyThumbprint: "b".repeat(43) }, consume),
  ).toBeNull();
  expect(await signer.consume(grant, { ...binding, runtimeEpoch: 2 }, consume)).toBeNull();
  expect(await signer.consume(grant + "tampered", binding, consume)).toBeNull();
  expect((await signer.consume(grant, binding, consume))?.organizationIds).toEqual(["org-a"]);
  expect(await signer.consume(grant, binding, consume)).toBeNull();
  const next = signer.issue({ ...binding, organizationIds: ["org-a"] });
  at += 60000;
  expect(await signer.consume(next.grant, binding, consume)).toBeNull();
});
