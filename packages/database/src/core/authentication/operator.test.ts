import { setupDatabase } from "../../testing/database/database";
import { clearOperatorMfa, readOperatorSession, verifyOperatorMfa } from "./operator";
import { session, user } from "./schema";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();

test("MFA proof belongs to the verified session, not all sessions of an enrolled operator", async () => {
  await f.db
    .update(user)
    .set({ role: "operator", twoFactorEnabled: true })
    .where(eq(user.id, "alice"));
  await f.db.insert(session).values(
    ["first", "second"].map((id) => ({
      id,
      userId: "alice",
      token: id,
      expiresAt: new Date(Date.now() + 60_000),
    })),
  );
  expect((await readOperatorSession(f.db, "first"))?.mfaVerifiedAt).toBeNull();
  await verifyOperatorMfa(f.db, "first");
  expect((await readOperatorSession(f.db, "first"))?.mfaVerifiedAt).toBeInstanceOf(Date);
  expect((await readOperatorSession(f.db, "second"))?.mfaVerifiedAt).toBeNull();
  await clearOperatorMfa(f.db, "alice");
  expect((await readOperatorSession(f.db, "first"))?.mfaVerifiedAt).toBeNull();
});

test("expired and impersonated sessions cannot supply operator identity", async () => {
  await f.db.insert(session).values([
    { id: "expired", userId: "alice", token: "expired", expiresAt: new Date(Date.now() - 1000) },
    {
      id: "impersonated",
      userId: "alice",
      token: "impersonated",
      expiresAt: new Date(Date.now() + 60_000),
      impersonatedBy: "someone",
    },
  ]);
  expect(await readOperatorSession(f.db, "expired")).toBeNull();
  expect(await readOperatorSession(f.db, "impersonated")).toBeNull();
});
