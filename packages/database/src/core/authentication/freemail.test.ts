import { setupDatabase } from "../../testing/database/database";
import { readFreemailList, saveFreemailList } from "./freemail";
import { freemailList } from "./freemail.schema";
import { expect, test } from "bun:test";

const f = setupDatabase();

test("saves the last good snapshot and replaces it on the next successful refresh", async () => {
  await f.db.delete(freemailList);
  expect(await readFreemailList(f.db)).toBeUndefined();
  const fetchedAt = new Date("2026-12-07T00:00:00Z");
  await saveFreemailList(f.db, ["old.test"], fetchedAt);
  expect(await readFreemailList(f.db)).toMatchObject({ domains: ["old.test"], fetchedAt });
  const later = new Date(fetchedAt.getTime() + 86_400_000);
  await saveFreemailList(f.db, ["new.test"], later);
  expect(await readFreemailList(f.db)).toMatchObject({
    domains: ["new.test"],
    fetchedAt: later,
  });
  expect(await f.db.select().from(freemailList)).toHaveLength(1);
});
