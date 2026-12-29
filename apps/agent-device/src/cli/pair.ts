import { apiProtocol, apiProtocolHeader } from "@substrate/contracts/compatibility";
import {
  createPairingOutput,
  deviceCredentialOutput,
  deviceApiVersion,
} from "@substrate/contracts/device-api";
import { harnessKinds } from "@substrate/contracts/harness-runtime";

import { DeviceError, StorageError } from "../errors.ts";
import { platformOrigin } from "../platform/client.ts";
import { acquireDataLock } from "../storage/lock.ts";
import { loadIdentity, savePairing } from "../storage/state.ts";
import { openFileVault } from "../vault/cipher.ts";
import { Console, Effect, Schedule } from "effect";
import { hostname } from "node:os";
import { z } from "zod";

const responseSchema = z.discriminatedUnion("success", [
  z.object({ success: z.literal(true), data: z.unknown() }),
  z.object({ success: z.literal(false), error: z.object({ code: z.string() }) }),
]);
export const pairDevice = Effect.fn("device.pair")(function* (directory: string, apiUrl: string) {
  yield* acquireDataLock(directory);
  const cipher = yield* Effect.tryPromise({
    try: () => openFileVault(directory),
    catch: (cause) => new StorageError({ cause }),
  });
  const identity = yield* Effect.tryPromise({
    try: () => loadIdentity(directory, cipher),
    catch: (cause) => new StorageError({ cause }),
  });
  const origin = platformOrigin(apiUrl);
  const request = (path: string, body: z.core.util.JSONType) =>
    Effect.tryPromise({
      try: async () => {
        const response = await fetch(new URL(`/api/v1/devices${path}`, origin), {
          method: "POST",
          headers: { "content-type": "application/json", [apiProtocolHeader]: String(apiProtocol) },
          body: JSON.stringify(body),
          redirect: "error",
          signal: AbortSignal.timeout(30_000),
        });
        return responseSchema.parse(await response.json());
      },
      catch: () =>
        new DeviceError({ code: "PAIRING_UNAVAILABLE", message: "Pairing server unavailable." }),
    });
  const created = yield* request("/pairings", {
    installationId: identity.installationId,
    publicKeyThumbprint: identity.publicKeyThumbprint,
    protocolVersion: deviceApiVersion,
    runtimeVersion: "0.1.0",
    name: hostname(),
    platform: process.platform,
    deviceKind: "standalone_daemon",
    capabilities: { harnesses: [...harnessKinds], interfacePreview: false, filesystemBrowse: true },
  });
  if (!created.success)
    return yield* new DeviceError({
      code: created.error.code,
      message: "Could not create pairing.",
    });
  const pairing = createPairingOutput.parse(created.data);
  const verification = new URL(
    `/devices/pair?userCode=${encodeURIComponent(pairing.userCode)}`,
    origin,
  );
  yield* Console.log(`Open ${verification.href}\nVerification code: ${pairing.userCode}`);
  const exchange = Effect.gen(function* () {
    if (Date.now() >= Date.parse(pairing.expiresAt))
      return yield* new DeviceError({ code: "PAIRING_EXPIRED", message: "Pairing expired." });
    const result = yield* request(`/pairings/${pairing.pairingId}/exchange`, {
      deviceCode: pairing.deviceCode,
    });
    if (!result.success)
      return yield* new DeviceError({
        code: result.error.code,
        message: "Pairing is waiting for approval.",
      });
    return deviceCredentialOutput.parse(result.data);
  });
  const credentials = yield* exchange.pipe(
    Effect.retry(
      Schedule.spaced(pairing.intervalSeconds * 1000).pipe(
        Schedule.setInputType<DeviceError>(),
        Schedule.while(
          ({ input }) =>
            input.code !== "PAIRING_EXPIRED" && Date.now() < Date.parse(pairing.expiresAt),
        ),
      ),
    ),
  );
  yield* Effect.tryPromise({
    try: () =>
      savePairing(directory, cipher, {
        platformOrigin: origin,
        userId: credentials.userId,
        credentials,
      }),
    catch: (cause) => new StorageError({ cause }),
  });
  yield* Console.log(`Paired device ${credentials.deviceId}.`);
});
