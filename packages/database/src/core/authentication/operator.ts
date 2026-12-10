import type { DatabaseExecutor } from "../executor";
import { session, user } from "./schema";
import { and, eq, gt, isNull } from "drizzle-orm";

/** Always read current authority from the primary database, not a session snapshot. */
export async function readOperatorSession(db: DatabaseExecutor, token: string) {
  const rows = await db
    .select({
      userId: user.id,
      name: user.name,
      email: user.email,
      emailVerified: user.emailVerified,
      role: user.role,
      banned: user.banned,
      twoFactorEnabled: user.twoFactorEnabled,
      mfaVerifiedAt: session.operatorMfaVerifiedAt,
    })
    .from(session)
    .innerJoin(user, eq(user.id, session.userId))
    .where(
      and(
        eq(session.token, token),
        gt(session.expiresAt, new Date()),
        isNull(session.impersonatedBy),
      ),
    );
  return rows.at(0) ?? null;
}

/** Called only after Better Auth has successfully checked a second factor. */
export async function verifyOperatorMfa(db: DatabaseExecutor, token: string) {
  await db
    .update(session)
    .set({ operatorMfaVerifiedAt: new Date() })
    .where(and(eq(session.token, token), gt(session.expiresAt, new Date())));
}

export async function clearOperatorMfa(db: DatabaseExecutor, userId: string) {
  await db.update(session).set({ operatorMfaVerifiedAt: null }).where(eq(session.userId, userId));
}
