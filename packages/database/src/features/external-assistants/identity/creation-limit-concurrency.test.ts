import { externalAssistantLimits } from "@substrate/contracts/external-assistants";

import { ValidationError } from "../../../errors";
import { setupDatabase } from "../../../testing/database/database";
import { assistantSettings } from "./test-support";
import { expect, test } from "bun:test";
import { sql } from "drizzle-orm";

const f = setupDatabase();

test("concurrent distinct assistants cannot both take the last workspace slot", async () => {
  const owner = assistantSettings(f.db, "alice", f.orgA);
  for (let index = 0; index < externalAssistantLimits.perUser - 1; index++)
    await owner.create({ provider: "muse", name: `Existing ${index}` });

  // Open both pool connections before racing; a cold pool can serialize the requests.
  await Promise.all([
    f.db.execute(sql`select pg_sleep(0.05)`),
    f.db.execute(sql`select pg_sleep(0.05)`),
  ]);
  const results = await Promise.allSettled([
    owner.create({ provider: "muse", name: "Concurrent first" }),
    owner.create({ provider: "muse", name: "Concurrent second" }),
  ]);

  expect(await owner.list()).toHaveLength(externalAssistantLimits.perUser);
  expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
  const rejected = results.filter((result) => result.status === "rejected");
  expect(rejected).toHaveLength(1);
  expect(rejected[0]!.reason).toBeInstanceOf(ValidationError);
});
