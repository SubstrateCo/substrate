import type {
  NativePushPlatform,
  NativePushProvider,
} from "@substrate/contracts/notifications/push";

import { session } from "../../../core/authentication/schema";
import type { DatabaseExecutor } from "../../../core/executor";
import { accountAttention } from "../../attention/summary";
import { nativePushDevices, pushSubscriptions } from "./push.schema";
import { and, eq, gt, inArray, sql, type SQL } from "drizzle-orm";

/** A push older than this is no longer news, so it is dropped. */
export const pushLifetimeMs = 15 * 60_000;

/** A subscription receives pushes while the session that saved it is live. */
export const liveSession = and(
  eq(session.id, pushSubscriptions.sessionId),
  gt(session.expiresAt, sql`now()`),
);

const liveDeviceSession = and(
  eq(session.id, nativePushDevices.sessionId),
  gt(session.expiresAt, sql`now()`),
);

/** The kinds of target this server delivers to. A kind it cannot send to is never read. */
export interface PushChannels {
  web: boolean;
  native: boolean;
}

export type WebPushTarget = { kind: "web"; endpoint: string; p256dh: string; auth: string };
export type NativePushTarget = {
  kind: "native";
  provider: NativePushProvider;
  token: string;
  platform: NativePushPlatform;
};
export type PushTarget = WebPushTarget | NativePushTarget;

/** The account's browsers and native devices that receive pushes now, in one read. */
export async function liveTargets(
  db: DatabaseExecutor,
  userId: string,
  channels: PushChannels,
): Promise<PushTarget[]> {
  const sets: SQL[] = [];
  if (channels.web)
    sets.push(sql`SELECT 'web' AS kind, ${pushSubscriptions.endpoint} AS address,
        ${pushSubscriptions.p256dh} AS p256dh, ${pushSubscriptions.auth} AS auth,
        NULL AS provider, NULL AS platform
      FROM ${pushSubscriptions} INNER JOIN ${session} ON ${liveSession}
      WHERE ${pushSubscriptions.userId} = ${userId}`);
  if (channels.native)
    sets.push(sql`SELECT 'native' AS kind, ${nativePushDevices.token} AS address,
        NULL AS p256dh, NULL AS auth,
        ${nativePushDevices.provider} AS provider, ${nativePushDevices.platform} AS platform
      FROM ${nativePushDevices} INNER JOIN ${session} ON ${liveDeviceSession}
      WHERE ${nativePushDevices.userId} = ${userId}`);
  if (!sets.length) return [];
  const rows = await db.execute<{
    kind: "web" | "native";
    address: string;
    p256dh: string | null;
    auth: string | null;
    provider: NativePushProvider | null;
    platform: NativePushPlatform | null;
  }>(sql.join(sets, sql` UNION ALL `));
  return rows.map((row) =>
    row.kind === "web"
      ? { kind: "web", endpoint: row.address, p256dh: row.p256dh!, auth: row.auth! }
      : { kind: "native", provider: row.provider!, token: row.address, platform: row.platform! },
  );
}

export const allChannels: PushChannels = { web: true, native: true };

/**
 * The recipient's live targets, and the badge count when one of them is a native device: one
 * attention read for the push, however many devices receive it. Null when no target is live.
 */
export async function pushAudience(db: DatabaseExecutor, userId: string, channels: PushChannels) {
  const targets = await liveTargets(db, userId, channels);
  if (!targets.length) return null;
  const badge = targets.some((target) => target.kind === "native")
    ? (await accountAttention(db, userId)).count
    : null;
  return { targets, badge };
}

/** Which of these users have a live browser subscription or native device, in one read. */
export async function usersWithLiveTargets(
  db: DatabaseExecutor,
  userIds: string[],
  channels: PushChannels,
) {
  const sets: SQL[] = [];
  if (channels.web)
    sets.push(sql`SELECT ${pushSubscriptions.userId} AS "userId"
      FROM ${pushSubscriptions} INNER JOIN ${session} ON ${liveSession}
      WHERE ${inArray(pushSubscriptions.userId, userIds)}`);
  if (channels.native)
    sets.push(sql`SELECT ${nativePushDevices.userId} AS "userId"
      FROM ${nativePushDevices} INNER JOIN ${session} ON ${liveDeviceSession}
      WHERE ${inArray(nativePushDevices.userId, userIds)}`);
  if (!sets.length) return [];
  const rows = await db.execute<{ userId: string }>(sql.join(sets, sql` UNION `));
  return rows.map((row) => row.userId);
}
