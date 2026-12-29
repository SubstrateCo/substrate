import { STORAGE_BYTES_PER_MEMBER, type StorageUsage } from "@substrate/contracts/files/input";

import { ConflictError, StorageQuotaExceededError } from "../../errors";
import type { DatabaseExecutor } from "../executor";
import { member } from "../organizations/schema";
import { fileUploads, organizationStorage, storedFiles } from "./schema";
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
 * Read pending and charged bytes together so a concurrent completion cannot count twice.
 * The uploader limit spans organizations; pending bytes apply only to this organization.
 */
export async function requireUploadCapacity(
  db: DatabaseExecutor,
  organizationId: string,
  uploader: string,
  bytes: number,
) {
  const [row] = await db.execute<{ tickets: number; total: string; quota: string }>(sql`
    select count(*)::int as tickets, ${quota(organizationId)} as quota,
      ${used(organizationId)} + coalesce(sum(size) filter (where organization_id = ${organizationId}), 0) as total
    from (
      select ${fileUploads.size}, ${fileUploads.organizationId} from ${fileUploads}
      where ${fileUploads.uploadedBy} = ${uploader} and ${fileUploads.purpose} = 'file'
        and ${fileUploads.expiresAt} > statement_timestamp() and ${fileUploads.deletedAt} is null
        and not exists (select 1 from ${storedFiles} where ${storedFiles.id} = ${fileUploads.id})
      limit 20
    ) pending`);
  if (row!.tickets >= 20)
    throw new ConflictError("Too many uploads are in progress. Finish them or try again later.");
  if (Number(row!.total) + bytes > Number(row!.quota))
    throw new StorageQuotaExceededError(Number(row!.quota));
}

export async function requireStorage(db: DatabaseExecutor, organizationId: string, bytes: number) {
  const usage = (await storageUsage(db, organizationId))!;
  if (usage.usedBytes + bytes > usage.quotaBytes)
    throw new StorageQuotaExceededError(usage.quotaBytes);
}

/**
 * Adds a new stored file's bytes in the transaction that inserts it. The guarded upsert compares
 * the latest committed counter, so concurrent completions cannot pass the quota together: the
 * second waits for the first's row write, then checks the sum again. No explicit lock is taken.
 */
export async function chargeStorage(tx: DatabaseExecutor, organizationId: string, bytes: number) {
  const [row] = await tx.execute<{ quota: string; charged: boolean }>(sql`
    with capacity as materialized (select ${quota(organizationId)} as quota),
    charge as (
      insert into ${organizationStorage} (organization_id, used_bytes)
      select ${organizationId}::text, ${bytes}::bigint from capacity where ${bytes}::bigint <= quota
      on conflict (organization_id) do update
        set used_bytes = ${organizationStorage.usedBytes} + excluded.used_bytes
        where ${organizationStorage.usedBytes} + excluded.used_bytes <= (select quota from capacity)
      returning 1
    )
    select quota, exists(select 1 from charge) as charged from capacity`);
  if (!row!.charged) throw new StorageQuotaExceededError(Number(row!.quota));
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
