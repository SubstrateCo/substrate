import { AccessDeniedError } from "../../errors";
import type { DatabaseExecutor } from "../executor";
import { user } from "./schema";
import { and, eq } from "drizzle-orm";

export async function requireVerifiedUser(db: DatabaseExecutor, userId: string) {
  const [person] = await db
    .select()
    .from(user)
    .where(and(eq(user.id, userId), eq(user.emailVerified, true)));
  if (!person) throw new AccessDeniedError();
  return person;
}
