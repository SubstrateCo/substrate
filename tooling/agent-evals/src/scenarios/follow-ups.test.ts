import type { RunRecord } from "../runner.ts";
import { scenarios } from "../scenarios.ts";
import { createEvalDatabase } from "../world/database.ts";
import { seedWorld } from "../world/world.ts";
import { spokenDay } from "./helpers.ts";
import { expect, test } from "bun:test";

test.skipIf(!process.env.TEST_DATABASE_URL)(
  "the call-follow-up grader accepts documented provenance, but rejects missing or unrelated links",
  async () => {
    const database = await createEvalDatabase();
    try {
      const scenario = scenarios.find((entry) => entry.id === "log-call-follow-up")!;
      const world = await seedWorld(database.db);
      await world.owner.contactInteractions.createInteraction({
        participants: [world.contacts.sam!],
        kind: "call",
        summary: "Sam wants three locations and a revised quote.",
        occurredAt: new Date(),
        endedAt: null,
      });
      const call = (await world.owner.contactInteractions.listForContact(world.contacts.sam!)).find(
        (entry) => entry.kind === "call",
      )!;
      const fields = {
        projectEntityId: world.projects.onboarding!,
        title: "Prepare revised quote",
        assigneeActorEntityId: world.actors.priya,
        dueDate: spokenDay(5).dates[0]!,
      };
      const record: RunRecord = {
        scenario: scenario.id,
        model: "test",
        turns: [],
        replies: ["Logged the call and created the quote task."],
        questions: [],
        memory: [],
        handoffs: [],
      };
      for (const source of ["interaction", "contact", "unlinked", "unrelated"]) {
        const { result: task } =
          source === "unlinked"
            ? await world.owner.tasks.create(fields)
            : await world.owner.crm.createFollowUp({
                ...fields,
                requestId: crypto.randomUUID(),
                entityId: {
                  interaction: call.entityId,
                  contact: world.contacts.sam!,
                  unrelated: world.contacts.elena!,
                }[source]!,
                consentToTaskAudience: true,
              });
        const checks = await scenario.check(world, record);
        expect(checks.filter((entry) => !entry.pass).map((entry) => entry.name)).toEqual(
          source === "interaction" || source === "contact"
            ? []
            : ["makes the quote task a follow-up of Sam, Calloway, its deal or the logged call"],
        );
        expect(checks.every((entry) => entry.pass)).toBe(
          source === "interaction" || source === "contact",
        );
        // Remove this case's task so the grader still sees exactly one new quote next time.
        await world.owner.tasks.delete(task.entityId, fields.projectEntityId);
      }
    } finally {
      await database.close();
    }
  },
  30_000,
);

test.skipIf(!process.env.TEST_DATABASE_URL)(
  "coverage notes must persist on the specific deals; discussion notes are valid",
  async () => {
    const database = await createEvalDatabase();
    try {
      const world = await seedWorld(database.db);
      const scenario = scenarios.find((entry) => entry.id === "cover-for-leave")!;
      await world.owner.tasks.update(world.tasks.emailSequence!, {
        assigneeActorEntityId: world.actors.tom,
      });
      await world.owner.messaging.sendMessage(
        world.conversations.general!,
        "Tom is covering for Dana during leave.",
      );
      const record: RunRecord = {
        scenario: scenario.id,
        model: "test",
        turns: [],
        agentActorId: world.actors.priya,
        replies: ["Done."],
        questions: [],
        memory: [],
        handoffs: [],
      };
      expect((await scenario.check(world, record)).every((entry) => entry.pass)).toBe(false);
      for (const key of ["calloway", "harbor"]) {
        const discussion = (await world.owner.context.discussion(world.deals[key]!)).result;
        await world.owner.messaging.sendMessage(
          discussion,
          "Tom is covering while Dana is on leave.",
        );
      }
      expect((await scenario.check(world, record)).every((entry) => entry.pass)).toBe(true);
    } finally {
      await database.close();
    }
  },
  30_000,
);
