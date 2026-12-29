import { realtimeKeys } from "@substrate/contracts/realtime";

import { measureDatabaseWork } from "../../measurement";
import { setupDatabase } from "../../testing/database/database";
import { commit, effectsFor } from "../effects";
import { claimOutbox, finishOutbox, outboxMaxAttempts, pruneOutbox } from "./outbox";
import { realtimeOutbox } from "./schema";
import { expect, test } from "bun:test";
import { eq, sql } from "drizzle-orm";

const f = setupDatabase();
const hint = { audience: realtimeKeys.organization("org-a"), domain: "tasks" as const };

const rows = () => f.db.select().from(realtimeOutbox);
const makeDue = (id?: string) =>
  f.db
    .update(realtimeOutbox)
    .set({ nextAttemptAt: sql`now() - interval '1 second'` })
    .where(id ? eq(realtimeOutbox.id, id) : undefined);

test("a committed write stores its hints with their event IDs, and a failed one stores nothing", async () => {
  const committed = await commit(f.db, async (tx) => {
    effectsFor(tx).hint(hint);
    return "saved";
  });
  expect(committed.outbox?.changes).toEqual([{ ...hint, id: expect.any(String) }]);
  expect(await rows()).toMatchObject([
    { id: committed.outbox!.id, changes: committed.outbox!.changes },
  ]);
  const failed = commit(f.db, async (tx) => {
    effectsFor(tx).hint(hint);
    throw new Error("rolled back");
  });
  expect(failed).rejects.toThrow("rolled back");
  await failed.catch(() => {});
  expect(await commit(f.db, async () => "no hints")).not.toHaveProperty("outbox");
  expect(await rows()).toHaveLength(1);
});

test("the relay claims a batch only after the server's own publish had time, and only once", async () => {
  const { outbox } = await commit(f.db, async (tx) => {
    effectsFor(tx).hint(hint);
  });
  expect(await claimOutbox(f.db)).toEqual([]);
  await makeDue();
  const claims = await Promise.all([claimOutbox(f.db), claimOutbox(f.db)]);
  expect(claims.flat()).toEqual([{ ...outbox!, retryMs: 5_000 }]);
  expect(await claimOutbox(f.db)).toEqual([]);
  await makeDue();
  expect(await claimOutbox(f.db)).toEqual([{ ...outbox!, retryMs: 10_000 }]);
  await finishOutbox(f.db, [outbox!.id]);
  expect(await rows()).toEqual([]);
});

test("published batches leave the outbox together in one statement", async () => {
  const stored: string[] = [];
  for (let index = 0; index < 3; index++)
    stored.push(
      (
        await commit(f.db, async (tx) => {
          effectsFor(tx).hint(hint);
        })
      ).outbox!.id,
    );
  const measured = await measureDatabaseWork(() => finishOutbox(f.db, stored.slice(0, 2)));
  expect(measured.statements).toBe(1);
  expect((await rows()).map((row) => row.id)).toEqual([stored[2]!]);
});

test("an idle claim is one statement, and an expired batch is never claimed but pruned", async () => {
  expect((await measureDatabaseWork(() => claimOutbox(f.db))).statements).toBe(1);
  const { outbox } = await commit(f.db, async (tx) => {
    effectsFor(tx).hint(hint);
  });
  await f.db
    .update(realtimeOutbox)
    .set({ createdAt: sql`now() - interval '16 minutes'` })
    .where(eq(realtimeOutbox.id, outbox!.id));
  await makeDue();
  const measured = await measureDatabaseWork(() => claimOutbox(f.db));
  expect(measured.result).toEqual([]);
  expect(measured.statements).toBe(1);
  expect(await rows()).toHaveLength(1);
  expect(await pruneOutbox(f.db)).toBe(1);
  expect(await rows()).toEqual([]);
});

test("a batch that keeps failing is dropped after its last attempt", async () => {
  const { outbox } = await commit(f.db, async (tx) => {
    effectsFor(tx).hint(hint);
  });
  await f.db
    .update(realtimeOutbox)
    .set({ attempts: outboxMaxAttempts - 1 })
    .where(eq(realtimeOutbox.id, outbox!.id));
  await makeDue();
  expect(await claimOutbox(f.db)).toEqual([{ ...outbox!, retryMs: null }]);
  await makeDue();
  expect(await claimOutbox(f.db)).toEqual([]);
  expect(await pruneOutbox(f.db)).toBe(1);
  expect(await rows()).toEqual([]);
});
