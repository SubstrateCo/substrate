import { canonicalJson, type JsonValue } from "@substrate/contracts/json";
import type { RequestOperation } from "@substrate/contracts/requests";

import { ConflictError } from "../../errors";
import type { DatabaseExecutor } from "../executor";
import type { RepositoryContext } from "../repository-context";
import { idempotentRequests } from "./schema";
import { and, eq, or } from "drizzle-orm";
import { createHash } from "node:crypto";
import { z } from "zod";

type RequestInput =
  | string
  | number
  | boolean
  | null
  | readonly (RequestInput | undefined)[]
  | { readonly [key: string]: RequestInput | undefined };

/** A row of the request ledger: who made the request, for which operation or tool, and its ID. */
export interface RequestKey {
  organizationId: string;
  actorEntityId: string;
  operation: string;
  requestId: string;
}

const json = z.json();

/** Hex SHA-256 of the canonical JSON of a request's input, as proposal action hashes are. */
export function requestFingerprint(input: RequestInput) {
  // JSON text turns an undefined list item into null and leaves out undefined fields.
  const text: unknown = JSON.parse(JSON.stringify(input));
  return createHash("sha256")
    .update(canonicalJson(json.parse(text)))
    .digest("hex");
}

const keyIs = (key: RequestKey) =>
  and(
    eq(idempotentRequests.organizationId, key.organizationId),
    eq(idempotentRequests.actorEntityId, key.actorEntityId),
    eq(idempotentRequests.operation, key.operation),
    eq(idempotentRequests.requestId, key.requestId),
  );

/**
 * Claims a request ID once. Returns null when this call claimed it, or the row of the earlier call
 * with the same key. The earlier call must have had the same input. The claim rolls back with
 * the caller's transaction, so a failed call can be retried.
 */
export async function claimRequest(db: DatabaseExecutor, key: RequestKey, fingerprint: string) {
  const [claimed] = await db
    .insert(idempotentRequests)
    .values({ ...key, fingerprint })
    .onConflictDoNothing()
    .returning({ requestId: idempotentRequests.requestId });
  if (claimed) return null;
  const [previous] = await db.select().from(idempotentRequests).where(keyIs(key));
  return verifyPrevious(previous, fingerprint);
}

function verifyPrevious<T extends { fingerprint: string }>(
  previous: T | undefined,
  fingerprint: string,
) {
  if (!previous) throw new ConflictError("The request did not finish. Try again.");
  if (previous.fingerprint !== fingerprint)
    throw new ConflictError("This request ID was already used with different input.");
  return previous;
}

type Receipt = RequestKey & { fingerprint: string };
const { organizationId, actorEntityId, operation, requestId, fingerprint } = idempotentRequests;
const receiptColumns = { organizationId, actorEntityId, operation, requestId, fingerprint };

function insertReceipts(db: DatabaseExecutor, batch: Receipt[]) {
  return db
    .insert(idempotentRequests)
    .values(batch)
    .onConflictDoNothing()
    .returning(receiptColumns);
}

/** Claim receipts in input order. Only the first occurrence of a new key wins. */
export async function claimReceipts(
  db: DatabaseExecutor,
  receipts: Receipt[],
  execute: (insert: ReturnType<typeof insertReceipts>, batch: Receipt[]) => Promise<Receipt[]> = (
    insert,
  ) => insert,
) {
  const claimed = new Set<number>();
  const key = (row: RequestKey) =>
    JSON.stringify([row.organizationId, row.actorEntityId, row.operation, row.requestId]);
  for (let start = 0; start < receipts.length; start += 256) {
    const batch = receipts.slice(start, start + 256);
    const inserted = await execute(insertReceipts(db, batch), batch);
    if (inserted.length === batch.length) {
      for (let i = 0; i < batch.length; i++) claimed.add(start + i);
      continue;
    }
    const fresh = new Set(inserted.map(key));
    const retries = batch.filter((row) => !fresh.has(key(row)));
    // A separate statement sees concurrent winners after ON CONFLICT has waited for them.
    const prior = retries.length
      ? await db
          .select(receiptColumns)
          .from(idempotentRequests)
          .where(or(...retries.map(keyIs)))
      : [];
    const saved = new Map([...inserted, ...prior].map((row) => [key(row), row]));
    for (const [i, row] of batch.entries()) {
      const id = key(row);
      verifyPrevious(saved.get(id), row.fingerprint);
      if (fresh.delete(id)) claimed.add(start + i);
    }
  }
  return claimed;
}

/** Stores the result of a claimed request, which a retry returns. */
export async function saveRequestResult(db: DatabaseExecutor, key: RequestKey, result: JsonValue) {
  await db.update(idempotentRequests).set({ result }).where(keyIs(key));
}

/**
 * The tool call that owns the ledger row for this request ID, if any. Its row records the domain
 * write too, so one agent call has one row. A retry of the call returns the tool's stored result
 * before the domain write runs again.
 */
function ownedByToolCall(ctx: RepositoryContext, requestId: string) {
  const { toolCall } = ctx.scope;
  return toolCall?.requestId === requestId ? toolCall : undefined;
}

/**
 * Claims a domain write. Returns null when this call runs it, or the record that the earlier call
 * with the same request ID wrote.
 */
export async function previousRequest(
  ctx: RepositoryContext,
  operation: RequestOperation,
  requestId: string,
  fingerprint: string,
) {
  if (ownedByToolCall(ctx, requestId)) return null;
  const { organizationId, actorEntityId } = ctx.scope;
  const previous = await claimRequest(
    ctx.db,
    { organizationId, actorEntityId, operation, requestId },
    fingerprint,
  );
  if (!previous) return null;
  if (!previous.entityId) throw new ConflictError("The request did not finish. Try again.");
  return previous.entityId;
}

/** Records the record that a claimed domain write wrote. */
export async function recordRequest(
  ctx: RepositoryContext,
  operation: RequestOperation,
  requestId: string,
  entityId: string,
) {
  const { organizationId, actorEntityId } = ctx.scope;
  const tool = ownedByToolCall(ctx, requestId)?.tool;
  await ctx.db
    .update(idempotentRequests)
    .set({ entityId })
    .where(keyIs({ organizationId, actorEntityId, operation: tool ?? operation, requestId }));
}
