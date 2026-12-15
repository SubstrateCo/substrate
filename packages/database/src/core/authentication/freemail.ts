import type { DatabaseExecutor } from "../executor";
import { freemailList } from "./freemail.schema";
import { eq } from "drizzle-orm";

const id = "asteroid";

export async function readFreemailList(
  db: DatabaseExecutor,
): Promise<typeof freemailList.$inferSelect | undefined> {
  const [row] = await db.select().from(freemailList).where(eq(freemailList.id, id));
  return row;
}

export async function saveFreemailList(db: DatabaseExecutor, domains: string[], fetchedAt: Date) {
  await db.insert(freemailList).values({ id, domains, fetchedAt }).onConflictDoUpdate({
    target: freemailList.id,
    set: { domains, fetchedAt },
  });
}
