import { STORAGE_BYTES_PER_MEMBER, type StorageUsage } from "@substrate/contracts/files/input";

import { StorageQuotaExceededError } from "../../errors";
import type { DatabaseExecutor } from "../executor";
import { member } from "../organizations/schema";
import { organizationStorage } from "./schema";
import { sql } from "drizzle-orm";

/**
 * The organization's pooled quota: a fixed share for each `member` row. Agents, invitations and
 * partner participants are not members, so they add nothing. The count reads the
 * `(organization_id, user_id)` unique index.
 */
function quota(organizationId: string) {
  return sql`((select count(*) from ${member} where ${member.organizationId} = ${organizationId}::text) * ${STORAGE_BYTES_PER_MEMBER}::bigint)`;
}

const used = (organizationId: string) =>
  sql`coalesce((select ${organizationStorage.usedBytes} from ${organizationStorage} where ${organizationStorage.organizationId} = ${organizationId}::text), 0)`;

/**
 * One statement: the counter row by primary key and the member count. With `memberUserId`, it
 * returns null unless that person is a member.
 */
export async function storageUsage(
  db: DatabaseExecutor,
  organizationId: string,
  memberUserId?: string,
): Promise<StorageUsage | null> {
  const membership = memberUserId
    ? sql`where exists (select 1 from ${member} where ${member.organizationId} = ${organizationId}::text and ${member.userId} = ${memberUserId})`
    : sql``;
  const [row] = await db.execute<{ used: string; quota: string }>(
    sql`select ${used(organizationId)} as used, ${quota(organizationId)} as quota ${membership}`,
  );
  if (!row) return null;
  return { usedBytes: Math.max(0, Number(row.used)), quotaBytes: Number(row.quota) };
}

/**
 * Rejects a new file early, before its bytes move. `pendingBytes` are the caller's own unfinished
 * uploads. `chargeStorage` is the exact check; this one only saves a doomed transfer.
 */
export async function requireStorage(
  db: DatabaseExecutor,
  organizationId: string,
  bytes: number,
  pendingBytes = 0,
) {
  const usage = (await storageUsage(db, organizationId))!;
  if (usage.usedBytes + pendingBytes + bytes > usage.quotaBytes)
    throw new StorageQuotaExceededError(usage.quotaBytes);
}

/**
 * Adds a new stored file's bytes in the transaction that inserts it. The guarded upsert compares
 * the latest committed counter, so concurrent completions cannot pass the quota together: the
 * second waits for the first's row write, then checks the sum again. No explicit lock is taken.
 */
export async function chargeStorage(tx: DatabaseExecutor, organizationId: string, bytes: number) {
  const limit = quota(organizationId);
  const charged = await tx.execute(sql`
    insert into ${organizationStorage} (organization_id, used_bytes)
    select ${organizationId}::text, ${bytes}::bigint where ${bytes}::bigint <= ${limit}
    on conflict (organization_id) do update
      set used_bytes = ${organizationStorage.usedBytes} + excluded.used_bytes
      where ${organizationStorage.usedBytes} + excluded.used_bytes <= ${limit}
    returning 1`);
  if (!charged.length) {
    const usage = await storageUsage(tx, organizationId);
    throw new StorageQuotaExceededError(usage!.quotaBytes);
  }
}

/** Returns deleted files' bytes, in one statement for any number of organizations. */
export async function releaseStorage(
  tx: DatabaseExecutor,
  files: { organizationId: string | null; size: number }[],
) {
  const totals = new Map<string, number>();
  for (const file of files)
    if (file.organizationId)
      totals.set(file.organizationId, (totals.get(file.organizationId) ?? 0) + file.size);
  if (!totals.size) return;
  const released = sql.join(
    [...totals].map(([id, bytes]) => sql`(${id}::text, ${bytes}::bigint)`),
    sql`, `,
  );
  await tx.execute(sql`
    update ${organizationStorage} set used_bytes = ${organizationStorage.usedBytes} - released.bytes
    from (values ${released}) as released(organization_id, bytes)
    where ${organizationStorage.organizationId} = released.organization_id`);
}
