import {
  deviceConnectGrantClaims,
  type DeviceConnectGrantPublicKey,
} from "@substrate/contracts/device-api";

import type { PairedState } from "../storage/state.ts";
import { createPublicKey, randomBytes, timingSafeEqual, verify } from "node:crypto";
import { z } from "zod";

export interface ClientSession {
  userId: string;
  deviceId: string;
  runtimeEpoch: number;
  organizationIds: string[];
  clientPublicKeyThumbprint: string;
  expiresAt: number;
  abort: AbortController;
}
const metadataSchema = z.strictObject({
  alg: z.literal("EdDSA"),
  typ: z.literal("substrate-device-connect+jwt"),
});
export function verifyConnectGrant(
  grant: string,
  key: DeviceConnectGrantPublicKey,
  now = Date.now(),
) {
  const [header, payload, signature, extra] = grant.split(".");
  const missingPart = !header || !payload || !signature;
  if (missingPart || extra || grant.length > 16_384) throw new Error("Invalid connect grant.");
  if (
    !verify(
      null,
      Buffer.from(`${header}.${payload}`),
      createPublicKey({ key, format: "jwk" }),
      Buffer.from(signature, "base64url"),
    )
  )
    throw new Error("Invalid connect grant signature.");
  metadataSchema.parse(JSON.parse(Buffer.from(header, "base64url").toString()));
  const claims = deviceConnectGrantClaims.parse(
    JSON.parse(Buffer.from(payload, "base64url").toString()),
  );
  const at = Math.floor(now / 1000);
  const invalidWindow =
    claims.expiresAt <= claims.issuedAt || claims.expiresAt - claims.issuedAt > 60;
  if (claims.issuedAt > at || claims.expiresAt <= at || invalidWindow)
    throw new Error("Connect grant expired.");
  return claims;
}
export const redeemInput = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("connect-grant"),
    grant: z.string().max(16384),
    clientPublicKeyThumbprint: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  }),
  z.strictObject({
    kind: z.literal("local-bootstrap"),
    token: z.string().min(32).max(200),
    clientPublicKeyThumbprint: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  }),
]);
export function createClientSessions(options: {
  state(): PairedState;
  active(): boolean;
  consume(jti: string, expiresAt: number): Promise<boolean>;
  bootstrapToken?: string;
  now?: () => number;
}) {
  const now = options.now ?? Date.now;
  const sessions = new Map<
    string,
    { session: ClientSession; timer: ReturnType<typeof setTimeout> }
  >();
  function revoke(token: string) {
    const entry = sessions.get(token);
    if (entry) {
      sessions.delete(token);
      clearTimeout(entry.timer);
      entry.session.abort.abort();
    }
  }
  const revokeAll = () => {
    for (const token of sessions.keys()) revoke(token);
  };
  return {
    revoke,
    revokeAll,
    async redeem(input: z.input<typeof redeemInput>) {
      if (!options.active()) throw new Error("Device revoked.");
      const state = options.state();
      let organizationIds = state.credentials.organizationIds;
      if (input.kind === "connect-grant") {
        const claims = verifyConnectGrant(
          input.grant,
          state.credentials.connectGrantPublicKey,
          now(),
        );
        const wrongPrincipal =
          claims.userId !== state.userId || claims.deviceId !== state.credentials.deviceId;
        const wrongRuntime =
          claims.runtimeEpoch !== state.credentials.runtimeEpoch ||
          claims.clientPublicKeyThumbprint !== input.clientPublicKeyThumbprint;
        if (
          wrongPrincipal ||
          wrongRuntime ||
          claims.organizationIds.some((id) => !organizationIds.includes(id))
        )
          throw new Error("Connect grant binding mismatch.");
        if (!(await options.consume(claims.jti, claims.expiresAt)))
          throw new Error("Connect grant already consumed.");
        organizationIds = claims.organizationIds;
      } else {
        const expected = options.bootstrapToken;
        if (
          !expected ||
          input.token.length !== expected.length ||
          !timingSafeEqual(Buffer.from(input.token), Buffer.from(expected))
        )
          throw new Error("Invalid bootstrap token.");
      }
      if (
        !options.active() ||
        options.state().credentials.runtimeEpoch !== state.credentials.runtimeEpoch
      )
        throw new Error("Device changed.");
      const token = randomBytes(32).toString("base64url");
      const expiresAt = now() + 15 * 60_000;
      const session: ClientSession = {
        userId: state.userId,
        deviceId: state.credentials.deviceId,
        runtimeEpoch: state.credentials.runtimeEpoch,
        organizationIds: [...organizationIds],
        clientPublicKeyThumbprint: input.clientPublicKeyThumbprint,
        expiresAt,
        abort: new AbortController(),
      };
      const timer = setTimeout(() => revoke(token), 15 * 60_000);
      timer.unref();
      sessions.set(token, { session, timer });
      return { token, expiresAt: new Date(expiresAt).toISOString() };
    },
    authenticate(authorization: string | undefined) {
      const token = authorization?.startsWith("Bearer ") ? authorization.slice(7) : "";
      const session = sessions.get(token)?.session;
      const state = options.state();
      if (!session || !options.active()) {
        revoke(token);
        return null;
      }
      const expired =
        session.expiresAt <= now() || session.runtimeEpoch !== state.credentials.runtimeEpoch;
      const changed =
        session.deviceId !== state.credentials.deviceId ||
        session.organizationIds.some((id) => !state.credentials.organizationIds.includes(id));
      if (expired || changed) {
        revoke(token);
        return null;
      }
      return session;
    },
  };
}
export type ClientSessions = ReturnType<typeof createClientSessions>;
