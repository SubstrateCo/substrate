import { sidebarSectionLimits } from "@substrate/contracts/messaging/sidebar";

import { ValidationError } from "../../../errors";
import { setupDatabase } from "../../../testing/database/database";
import { backendOf, untilBlockedBy } from "../../../testing/locks";
import { messagingSidebarSections } from "./sidebar.schema";
import { expect, test } from "bun:test";
import { sql } from "drizzle-orm";

const f = setupDatabase();

test("concurrent section creation at 49 keeps the limit and leaves every section reorderable", async () => {
  const alice = f.messaging("alice");
  await f.db.insert(messagingSidebarSections).values(
    Array.from({ length: sidebarSectionLimits.sections - 1 }, (_, position) => ({
      organizationId: f.orgA,
      actorEntityId: f.alice,
      name: `Section ${position}`,
      position,
    })),
  );

  const pending: Promise<PromiseSettledResult<unknown>>[] = [];
  await f.db.transaction(async (tx) => {
    // Reads can pass, but neither new section can commit until both requests overlap.
    await tx.execute(sql`LOCK TABLE messaging_sidebar_sections IN SHARE MODE`);
    const holder = await backendOf(tx);
    for (const name of ["First contender", "Second contender"])
      pending.push(
        alice.createSidebarSection({ name }).then(
          (value) => ({ status: "fulfilled", value }),
          (reason) => ({ status: "rejected", reason }),
        ),
      );
    await untilBlockedBy(holder, ...pending);
  });

  const results = await Promise.all(pending);
  const sections = await alice.listSidebarSections();
  expect(sections).toHaveLength(sidebarSectionLimits.sections);
  expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
  const rejected = results.filter((result) => result.status === "rejected");
  expect(rejected).toHaveLength(1);
  expect(rejected[0]!.reason).toBeInstanceOf(ValidationError);

  const reversed = sections.map((section) => section.id).reverse();
  await alice.reorderSidebarSections(reversed);
  expect((await alice.listSidebarSections()).map((section) => section.id)).toEqual(reversed);
});
