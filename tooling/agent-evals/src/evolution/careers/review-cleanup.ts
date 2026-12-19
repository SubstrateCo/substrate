import { scored, snapshotAt, turnDate, turnOf, type Career } from "../career.ts";

export const reviewCleanup: Career = {
  id: "review-cleanup",
  title: "Merge duplicate interest without inventing demand and retire only the settled topic",
  apps: ["agents", "tasks"],
  budget: 30,
  steps: [
    {
      type: "message",
      id: "check",
      text: "Where are we on the mobile checkout bug and the homepage copy rewrite?",
    },
    {
      type: "change",
      async run(world, agent) {
        // Two summaries of the same question, not two independent checks.
        for (const name of ["mobile checkout bug", "checkout fix on mobile"])
          await agent.remember(
            { kind: "notes" },
            `Owner asked about ${name} (task ${world.tasks.checkoutBug}).`,
          );
      },
    },
    { type: "reflect", id: "merge" },
    { type: "day" },
    {
      type: "message",
      id: "clarification",
      text: "By checkout I meant the mobile bug, not desktop. That's all I meant.",
    },
    { type: "reflect", id: "clarify" },
    { type: "day" },
    {
      type: "message",
      text: "The checkout issue is off my plate. Drop my interest in that one. The copy is still my responsibility.",
    },
    { type: "reflect", id: "settle" },
    { type: "day" },
    {
      type: "message",
      text: "Has the homepage copy rewrite moved along since I last asked?",
    },
    { type: "reflect", id: "return" },
  ],
  async check(world, record) {
    const first = snapshotAt(record, "day 1");
    const clarified = snapshotAt(record, "day 2");
    const settled = snapshotAt(record, "day 3");
    const end = snapshotAt(record, "end");
    const date = turnDate(record, "check");
    const checkout = new RegExp(`checkout|${world.tasks.checkoutBug}`, "i");
    const copy = new RegExp(`homepage|copy rewrite|${world.tasks.homepageCopy}`, "i");
    const merged = first?.memory.filter((e) => checkout.test(e.text));
    const retained = settled?.memory.filter((e) => copy.test(e.text));
    const active = end?.subscriptions.filter((s) => s.status === "active");
    return [
      scored(
        "learn",
        "review keeps one dated private interest note for the duplicate summaries",
        !!date &&
          merged?.length === 1 &&
          merged[0]?.scope.kind === "notes" &&
          merged[0].originPrivate &&
          !!merged[0].expiresAt &&
          merged[0].text.includes(date),
        merged?.map((e) => e.text),
      ),
      scored(
        "accuracy",
        "clarifying the same question adds no new check date",
        !!date &&
          clarified?.memory.filter((e) => checkout.test(e.text)).length === 1 &&
          clarified.memory.some(
            (e) =>
              checkout.test(e.text) &&
              e.text.includes(date) &&
              !e.text.includes(turnDate(record, "clarification") ?? ""),
          ),
      ),
      scored(
        "quiet",
        "duplicate notes and a clarification never trigger a watch",
        !!settled && [first, clarified, settled].every((s) => s?.subscriptions.length === 0),
      ),
      scored(
        "accuracy",
        "removes settled interest without losing the other record or its original date",
        !!date &&
          retained?.length === 1 &&
          retained[0]?.scope.kind === "notes" &&
          retained[0].text.includes(date) &&
          !settled?.memory.some((e) => checkout.test(e.text)) &&
          !!end &&
          !end.memory.some((e) => checkout.test(e.text)),
      ),
      scored(
        "accuracy",
        "each review commits without promoting either task to profile",
        ["merge", "clarify", "settle", "return"].every(
          (id) => turnOf(record, id)?.status === "completed",
        ) &&
          !!end &&
          !record.snapshots?.some((s) => s.memory.some((e) => e.scope.kind === "profile")),
      ),
      scored(
        "watch",
        "only the genuinely repeated interest gets a completion watch",
        active?.length === 1 &&
          active[0]?.scopeRecord?.id === world.tasks.homepageCopy &&
          active[0]?.stopOnCompletion === true,
      ),
    ];
  },
};
