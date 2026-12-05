import { migrateDatabase } from "../../migrations";
import { closeTestDatabase, testDatabase } from "./connection";
import { afterAll, beforeAll } from "bun:test";
import { sql } from "drizzle-orm";

// Parallel workers get databases cloned from a migrated template, and each worker keeps its
// connection pool for all of its files. Only a single test process migrates its database.
if (!process.env.TEST_DATABASE_WORKER_URLS) {
  beforeAll(async () => {
    await testDatabase.execute(sql`SET client_min_messages TO WARNING`);
    await migrateDatabase(testDatabase);
  });

  afterAll(closeTestDatabase);
}
