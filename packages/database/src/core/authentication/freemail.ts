import type { DatabaseExecutor } from "../executor";
import { freemailList } from "./freemail.schema";
import { and, eq, lte } from "drizzle-orm";

const id = "asteroid";

export async function readFreemailList(db: DatabaseExecutor) {
  const [row] = await db.select().from(freemailList).where(eq(freemailList.id, id));
  return row;
}

export async function claimFreemailRefresh(db: DatabaseExecutor, now: Date) {
  const lease = {
    nextAttemptAt: new Date(now.getTime() + 5 * 60_000),
    leaseToken: crypto.randomUUID(),
  };
  const [row] = await db
    .insert(freemailList)
    .values({ id, ...lease })
    .onConflictDoUpdate({
      target: freemailList.id,
      set: lease,
      setWhere: lte(freemailList.nextAttemptAt, now),
    })
    .returning();
  return row;
}

export async function finishFreemailRefresh(
  db: DatabaseExecutor,
  leaseToken: string,
  result: { nextAttemptAt: Date; domains?: string[]; fetchedAt?: Date },
) {
  const [row] = await db
    .update(freemailList)
    .set({ ...result, leaseToken: null })
    .where(and(eq(freemailList.id, id), eq(freemailList.leaseToken, leaseToken)))
    .returning();
  return row;
}
