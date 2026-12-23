import { user } from "../../core/authentication/schema";
import { setupDatabase } from "../../testing/database/database";
import { operatorUsers } from "./directory";
import { expect, test } from "bun:test";

const f = setupDatabase();

test("status filtering applies before pagination and counts only matching users", async () => {
  await f.db.insert(user).values([
    ...Array.from({ length: 28 }, (_, index) => ({
      id: `filter-banned-${index}`,
      name: `Filter account ${String(index).padStart(2, "0")}`,
      email: `filter-banned-${index}@example.com`,
      banned: true,
    })),
    {
      id: "filter-active",
      name: "Filter account active",
      email: "filter-active@example.com",
      banned: false,
    },
    {
      id: "filter-null",
      name: "Filter account null",
      email: "filter-null@example.com",
      banned: null,
    },
  ]);
  const first = await operatorUsers(f.db, "Filter account", 0, "banned");
  const second = await operatorUsers(f.db, "Filter account", 25, "banned");
  expect(first.total).toBe(28);
  expect(first.users).toHaveLength(25);
  expect(first.users.every((person) => person.banned)).toBe(true);
  expect(second.total).toBe(28);
  expect(second.users.map((person) => person.id)).toEqual([
    "filter-banned-25",
    "filter-banned-26",
    "filter-banned-27",
  ]);
  const active = await operatorUsers(f.db, "Filter account", 0, "active");
  expect(active.total).toBe(2);
  expect(active.users.map((person) => person.id)).toEqual(["filter-active", "filter-null"]);
  expect((await operatorUsers(f.db, "Filter account", 0, "all")).total).toBe(30);
  expect((await operatorUsers(f.db, "filter-active@example.com", 0, "banned")).total).toBe(0);
});
