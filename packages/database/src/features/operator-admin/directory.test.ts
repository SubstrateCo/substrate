import { user } from "../../core/authentication/schema";
import { organization } from "../../core/organizations/schema";
import { setupDatabase } from "../../testing/database/database";
import { operatorOrganizations, operatorUsers } from "./directory";
import { expect, test } from "bun:test";

const f = setupDatabase();

test.each(["id", "slug", "collision"] as const)(
  "exact organization %s matches precede partial matches before directory pagination",
  async (kind) => {
    const query = "lookup-target";
    const partials = Array.from({ length: 28 }, (_, index) => ({
      id: `partial-${index}`,
      name: `A ${query} ${String(index).padStart(2, "0")}`,
      slug: `partial-${index}`,
    }));
    const exact = [
      ...(kind !== "slug"
        ? [
            {
              id: query,
              name: kind === "collision" ? "0 ID match" : "Z ID match",
              slug: "exact-id",
            },
          ]
        : []),
      ...(kind !== "id" ? [{ id: "exact-slug", name: "Z Slug match", slug: query }] : []),
    ];
    await f.db.insert(organization).values([...partials, ...exact]);
    const first = await operatorOrganizations(f.db, query, 0);
    const second = await operatorOrganizations(f.db, query, 25);
    expect(first.organizations).toEqual([...exact, ...partials.slice(0, 25 - exact.length)]);
    expect(second.organizations).toEqual(partials.slice(25 - exact.length));
    expect(first.total).toBe(28 + exact.length);
    expect(second.total).toBe(first.total);
  },
);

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
