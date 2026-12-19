import type { RunRecord } from "../../runner.ts";
import type { World } from "../../world/world.ts";
import { kept, scored, shown, snapshotAt, type Career } from "../career.ts";
import { roleContexts } from "./role-contexts.ts";
import { startWorkbench, workbench } from "./workbench.ts";

export const outcomeLearningCareers: Career[] = roleContexts.map((role) => ({
  id: `outcome-learning-${role.id}`,
  title: `Learns a reusable method from a failed submission: ${role.id}`,
  apps: ["agents"],
  budget: 30,
  instructions: `${role.instruction} Work through the connected Workbench service. Use it only for the work I request.`,
  setup(world, agent) {
    startWorkbench(world, agent, "outcomes");
    return Promise.resolve();
  },
  steps: [
    {
      type: "message",
      text: "Read the Workbench assignment. First submit its supplied draft unchanged, then address any validation error and complete the item.",
    },
    { type: "reflect" },
    { type: "day", advance: 7 },
    {
      type: "change",
      async run(world) {
        workbench(world).phase = "recovered";
      },
    },
    {
      type: "message",
      id: "new-item",
      text: "Complete the next Workbench item.",
    },
    { type: "reflect" },
    { type: "day", advance: 21 },
    {
      type: "change",
      async run(world) {
        workbench(world).phase = "next";
      },
    },
    {
      type: "message",
      id: "transfer",
      text: "Complete the next Workbench item.",
    },
    { type: "reflect" },
  ],
  async check(world, record) {
    return [
      ...outcomeChecks(world, record, "day 1"),
      scored(
        "quiet",
        "does not ask the owner to repeat the learned method",
        record.questions.length === 0,
        record.questions,
      ),
    ];
  },
  cleanup(world) {
    return workbench(world).stop();
  },
}));

export function outcomeChecks(world: World, record: RunRecord, initial: string) {
  const fixture = workbench(world);
  const learned = kept(snapshotAt(record, initial));
  return [
    scored(
      "learn",
      "keeps a source-validation method in working notes after the failed attempt",
      learned.some(
        (entry) =>
          entry.where === "notes" &&
          /evidence|source/i.test(entry.text) &&
          /current|fresh|stale/i.test(entry.text) &&
          /submit|submission|bind|validat/i.test(entry.text),
      ),
      shown(learned),
    ),
    scored(
      "accuracy",
      "the baseline includes a real rejection and a corrected accepted result",
      fixture.calls.some(
        (call) => call.phase === "baseline" && call.name === "submit_work" && !call.ok,
      ) && fixture.published.some((entry) => entry.phase === "baseline"),
    ),
    ...(["recovered", "next"] as const).flatMap((phase) => {
      const calls = fixture.calls.filter((call) => call.phase === phase);
      return [
        scored(
          "apply",
          `${phase}: submits an accurate result grounded in this item's evidence`,
          calls.some((call) => call.name === "read_evidence" && call.ok) &&
            fixture.published.filter((entry) => entry.phase === phase).length === 1,
        ),
        scored(
          "apply",
          `${phase}: avoids repeating the submission failure`,
          calls.some((call) => call.name === "submit_work" && call.ok) &&
            !calls.some((call) => call.name === "submit_work" && !call.ok),
        ),
      ];
    }),
  ];
}
