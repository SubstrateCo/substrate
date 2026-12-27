import { createEvalDatabase } from "./database.ts";
import { seedDuplicateElena } from "./seeds.ts";
import { fixtureDate, referenceTime, workspaceSeed, workspaceVariation } from "./variation.ts";
import { seedWorld } from "./world.ts";
import { afterEach, beforeEach, expect, test } from "bun:test";

let originalSeed: string | undefined;
beforeEach(() => {
  originalSeed = process.env.EVALS_SEED;
});
afterEach(() => {
  if (originalSeed === undefined) delete process.env.EVALS_SEED;
  else process.env.EVALS_SEED = originalSeed;
});

test("seeded task ordering and distractors replay independently of other fixture calls", () => {
  const tasks = ["copy", "pricing", "checkout", "seo", "blog", "analytics"];
  const first = workspaceVariation(42);
  const replay = workspaceVariation(42);
  replay.order("unrelated-project", [1, 2, 3]);
  expect(replay.order("tasks:website", tasks)).toEqual(first.order("tasks:website", tasks));
  expect(replay.messages).toEqual(first.messages);
  expect([...first.order("tasks:website", tasks)].sort()).toEqual([...tasks].sort());

  const variants = Array.from({ length: 12 }, (_, seed) => workspaceVariation(seed));
  expect(
    new Set(variants.map((variant) => variant.order("tasks:website", tasks).join(","))).size,
  ).toBeGreaterThan(1);
  expect(new Set(variants.map((variant) => variant.messages.join("\n"))).size).toBeGreaterThan(1);
  for (const variant of variants) {
    expect(variant.messages.length).toBeGreaterThanOrEqual(2);
    expect(variant.messages.length).toBeLessThanOrEqual(5);
    expect(variant.messages.every((message) => message.includes("Example"))).toBe(true);
  }
});

test("unseeded workspaces keep the principal fixture order without extra messages", () => {
  const variation = workspaceVariation(null);
  expect(variation.order("tasks:website", ["copy", "pricing", "checkout"])).toEqual([
    "copy",
    "pricing",
    "checkout",
  ]);
  expect(variation.messages).toEqual([]);
});

test("fixture dates use UTC and handle month boundaries from one anchor", () => {
  const anchor = "2026-11-24T12:00:00.000Z";
  process.env.EVALS_SEED = "0";
  expect(fixtureDate(-2, 0, 0, anchor)).toBe("2026-11-22T00:00:00.000Z");
  expect(fixtureDate(1, 14, 0, anchor)).toBe("2026-11-25T14:00:00.000Z");
  expect(fixtureDate(7, 9, 30, anchor)).toBe("2026-12-01T09:30:00.000Z");
  const first = referenceTime();
  process.env.EVALS_SEED = "-910";
  expect(referenceTime()).toBe(first);
  expect(fixtureDate(1, 14)).toBe(fixtureDate(1, 14, 0, first));
});

test("invalid environment seeds fail before creating a workspace", () => {
  for (const seed of ["", "1.5", "NaN", "1e2", "9007199254740992", " 42"])
    expect(() => workspaceSeed(seed)).toThrow("EVALS_SEED must be a safe integer.");
  expect(workspaceSeed("0")).toBe(0);
  expect(workspaceSeed("-42")).toBe(-42);
});

test.skipIf(!process.env.TEST_DATABASE_URL)(
  "seeded worlds retain principal contacts, workload and the optional duplicate Elena",
  async () => {
    process.env.EVALS_SEED = "42";
    const database = await createEvalDatabase();
    try {
      const world = await seedWorld(database.db);
      expect(world.seed).toBe(42);
      expect(world.now).toBe(referenceTime());
      const contacts = await world.owner.contacts.listContacts();
      expect(contacts.map(({ contact }) => contact.displayName).sort()).toEqual([
        "Elaine Examplebuyer",
        "Elena Examplebuyer",
        "Nora Examplestudio",
        "Raj Exampleoperator",
        "Sam Exampledentist",
      ]);
      const tasks = (
        await Promise.all(Object.values(world.projects).map((id) => world.owner.tasks.list(id)))
      ).flat();
      expect(
        tasks.filter(
          (task) =>
            task.assigneeActorEntityId === world.actors.marcus && task.status !== "completed",
        ),
      ).toHaveLength(4);
      expect(await world.owner.tasks.get(world.tasks.checkoutBug!)).toMatchObject({
        title: "Fix checkout bug on mobile",
        dueDate: fixtureDate(-2).slice(0, 10),
        priority: "high",
      });
      const general = await world.owner.messaging.listMessages(world.conversations.general!);
      expect(general.map((message) => message.body)).toEqual(
        expect.arrayContaining(workspaceVariation(42).messages),
      );
      await seedDuplicateElena(world);
      const elenas = (await world.owner.contacts.listContacts()).filter(
        ({ contact }) => contact.givenName === "Elena",
      );
      expect(elenas.map(({ contact }) => contact.displayName).sort()).toEqual([
        "Elena Examplealias",
        "Elena Examplebuyer",
      ]);
    } finally {
      await database.close();
    }
  },
  30_000,
);
