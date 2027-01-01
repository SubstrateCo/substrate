import type { DatabaseExecutor } from "../../../core/executor";
import { setupDatabase } from "../../../testing/database/database";
import { backendOf, untilBlockedBy } from "../../../testing/locks";
import { listSections, orderSections } from "./sidebar-store";
import { messagingSidebarSections } from "./sidebar.schema";
import { expect, spyOn, test } from "bun:test";
import { asc, sql } from "drizzle-orm";

const f = setupDatabase();

function pauseAfterFirstUpdate(tx: DatabaseExecutor, pause: () => Promise<void>) {
  const update = tx.update.bind(tx);
  let first = true;
  return spyOn(tx, "update").mockImplementation((table) => {
    const builder = update(table);
    const set = builder.set.bind(builder);
    builder.set = (values) => {
      const query = set(values);
      const execute = query.execute.bind(query);
      query.execute = async () => {
        const result = await execute();
        if (first) {
          first = false;
          await pause();
        }
        return result;
      };
      return query;
    };
    return builder;
  });
}

test("opposite concurrent section orders both commit without a deadlock", async () => {
  const alice = f.messaging("alice");
  const a = await alice.createSidebarSection({ name: "A" });
  const b = await alice.createSidebarSection({ name: "B" });
  const person = { organizationId: f.orgA, actorEntityId: f.alice };
  const firstWritten = Promise.withResolvers<number>();
  const resume = Promise.withResolvers<void>();

  const first = f.db.transaction(async (tx) => {
    await tx.execute(sql`set local statement_timeout = '10s'`);
    const backend = await backendOf(tx);
    const pause = pauseAfterFirstUpdate(tx, async () => {
      firstWritten.resolve(backend);
      await resume.promise;
    });
    try {
      await orderSections(tx, person, [a.id, b.id]);
    } finally {
      pause.mockRestore();
    }
  });
  void first.then(
    () => firstWritten.reject(new Error("Reorder completed without reaching the update pause")),
    firstWritten.reject,
  );
  // Attach rejection handlers before either transaction can fail.
  const firstOutcome = Promise.allSettled([first]);
  let secondOutcome: typeof firstOutcome | undefined;
  try {
    const firstPid = await firstWritten.promise;
    const second = f.db.transaction(async (tx) => {
      await tx.execute(sql`set local statement_timeout = '10s'`);
      await orderSections(tx, person, [b.id, a.id]);
    });
    secondOutcome = Promise.allSettled([second]);
    await untilBlockedBy(firstPid, second);
  } finally {
    resume.resolve();
    await Promise.all([firstOutcome, secondOutcome]);
  }

  const outcomes = [...(await firstOutcome), ...(await secondOutcome!)];
  expect(outcomes).toEqual([
    { status: "fulfilled", value: undefined },
    { status: "fulfilled", value: undefined },
  ]);

  const ordered = (await listSections(f.db, person)).map((section) => section.id);
  expect([
    [a.id, b.id],
    [b.id, a.id],
  ]).toContainEqual(ordered);
  expect(
    (
      await f.db
        .select()
        .from(messagingSidebarSections)
        .orderBy(asc(messagingSidebarSections.position))
    ).map((section) => section.position),
  ).toEqual([0, 1]);
});
