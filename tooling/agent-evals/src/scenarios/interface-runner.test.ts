import { createEvalDatabase } from "../world/database.ts";
import { enable } from "../world/seeds.ts";
import { seedWorld } from "../world/world.ts";
import { openBuilt } from "./interface-runner.ts";
import { expect, test } from "bun:test";

test.skipIf(!process.env.TEST_DATABASE_URL)(
  "interface input metadata keeps date and prose fields distinguishable",
  async () => {
    const database = await createEvalDatabase();
    try {
      const world = await seedWorld(database.db);
      await enable(world, "interfaces");
      await world.owner.interfaces.create({
        requestId: crypto.randomUUID(),
        name: "Meeting form",
        description: "Date and note fields.",
        definition: {
          spec: {
            root: "page",
            state: { date: "", note: "" },
            elements: {
              page: { type: "Stack", props: { gap: "md" }, children: ["date", "note"] },
              date: {
                type: "TextInput",
                props: { label: "Meeting date", value: { $bindState: "/date" } },
                children: [],
              },
              note: {
                type: "TextInput",
                props: { label: "Notes", value: { $bindState: "/note" } },
                children: [],
              },
            },
          },
          scripts: { actions: {} },
          network: { hosts: [] },
        },
      });
      const page = await openBuilt(world);
      expect(page?.fields("TextInput")).toEqual([
        { path: "/date", label: "Meeting date" },
        { path: "/note", label: "Notes" },
      ]);
      for (const field of page?.fields("TextInput") ?? [])
        page?.set(field.path, /date/i.test(field.label) ? "2026-12-07" : "Bring the redlines");
      expect(page?.state()).toEqual({ date: "2026-12-07", note: "Bring the redlines" });
    } finally {
      await database.close();
    }
  },
  30_000,
);

test.skipIf(!process.env.TEST_DATABASE_URL)(
  "metric checks resolve the selected value rather than accepting every number in hidden state",
  async () => {
    const database = await createEvalDatabase();
    try {
      const world = await seedWorld(database.db);
      await enable(world, "interfaces");
      await world.owner.interfaces.create({
        requestId: crypto.randomUUID(),
        name: "Conditional spend",
        description: "Conditional metric fixture.",
        definition: {
          spec: {
            root: "metric",
            state: { status: "approved", approved: 670, evaluating: 450 },
            elements: {
              metric: {
                type: "Metric",
                children: [],
                props: {
                  label: "Monthly cost",
                  value: {
                    $cond: { $state: "/status", eq: "approved" },
                    $then: { $state: "/approved" },
                    $else: { $state: "/evaluating" },
                  },
                },
              },
            },
          },
          scripts: { actions: {} },
          network: { hosts: [] },
        },
      });
      const page = await openBuilt(world);
      expect(page?.props("Metric").map((props) => props.value)).toEqual([670]);
      page?.set("/status", "evaluating");
      expect(page?.props("Metric").map((props) => props.value)).toEqual([450]);
      expect(page?.state().approved).toBe(670);
      expect(page?.state().evaluating).toBe(450);
    } finally {
      await database.close();
    }
  },
  30_000,
);
