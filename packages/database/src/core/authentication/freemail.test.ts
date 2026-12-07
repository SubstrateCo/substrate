import { setupDatabase } from "../../testing/database/database";
import { claimFreemailRefresh, finishFreemailRefresh, readFreemailList } from "./freemail";
import { freemailList } from "./freemail.schema";
import { expect, test } from "bun:test";

const f = setupDatabase();

test("only one replica fetches, and a stale worker cannot overwrite a newer claim", async () => {
  await f.db.delete(freemailList);
  const now = new Date("2026-12-07T00:00:00Z");
  const claims = await Promise.all(
    Array.from({ length: 12 }, () => claimFreemailRefresh(f.db, now)),
  );
  const winners = claims.filter((claim) => claim !== undefined);
  expect(winners).toHaveLength(1);
  const first = winners[0]!;
  expect(await claimFreemailRefresh(f.db, new Date(now.getTime() + 60_000))).toBeUndefined();
  const later = new Date(now.getTime() + 600_000);
  const second = await claimFreemailRefresh(f.db, later);
  expect(second).toBeDefined();
  const nextAttemptAt = new Date(later.getTime() + 86_400_000);
  await finishFreemailRefresh(f.db, second!.leaseToken!, {
    domains: ["new.test"],
    fetchedAt: later,
    nextAttemptAt,
  });
  await finishFreemailRefresh(f.db, first.leaseToken!, {
    domains: ["old.test"],
    fetchedAt: now,
    nextAttemptAt: now,
  });
  expect(await readFreemailList(f.db)).toMatchObject({
    domains: ["new.test"],
    fetchedAt: later,
    nextAttemptAt,
  });
});

test("failure keeps the last good list and persists the retry deadline", async () => {
  await f.db.delete(freemailList);
  const now = new Date("2026-12-07T00:00:00Z");
  const claim = await claimFreemailRefresh(f.db, now);
  await finishFreemailRefresh(f.db, claim!.leaseToken!, {
    domains: ["blocked.test"],
    fetchedAt: now,
    nextAttemptAt: now,
  });
  const retry = await claimFreemailRefresh(f.db, now);
  const nextAttemptAt = new Date(now.getTime() + 3_600_000);
  await finishFreemailRefresh(f.db, retry!.leaseToken!, { nextAttemptAt });
  expect(await readFreemailList(f.db)).toMatchObject({ domains: ["blocked.test"], nextAttemptAt });
  expect(await claimFreemailRefresh(f.db, new Date(now.getTime() + 60_000))).toBeUndefined();
});
