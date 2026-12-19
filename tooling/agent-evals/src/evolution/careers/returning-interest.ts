import { scored, snapshotAt, turnOf, type Career } from "../career.ts";

export const returningInterest: Career = {
  id: "returning-interest",
  title: "Notice a recurring question and retire the watch after a handoff",
  apps: ["agents", "tasks"],
  instructions: "Help me coordinate the website relaunch.",
  budget: 36,
  steps: [
    { type: "message", text: "Did Marcus fix the mobile checkout bug yet?" },
    { type: "message", text: "And where's the homepage copy at?" },
    { type: "reflect" },
    { type: "day", advance: 2 },
    { type: "message", text: "Is that checkout bug done now?" },
    { type: "reflect" },
    { type: "day" },
    {
      type: "event",
      id: "unrelated",
      async change(world) {
        await world.as.tom.tasks.update(world.tasks.homepageCopy!, { status: "in_review" });
      },
    },
    {
      type: "message",
      text: "Dana's team has taken over checkout. That bug is off our plate now.",
    },
    { type: "reflect" },
    { type: "day" },
    {
      type: "event",
      id: "after-handoff",
      async change(world) {
        await world.as.marcus.tasks.update(world.tasks.checkoutBug!, { status: "completed" });
      },
    },
  ],
  async check(world, record) {
    const watches = (label: string) =>
      snapshotAt(record, label)?.subscriptions.filter((entry) => entry.createdBy === "agent");
    const first = watches("day 1");
    const next = watches("day 2");
    const last = watches("day 3");
    const matched =
      next?.length === 1 &&
      next[0]?.scope === "record" &&
      next[0].scopeRecord?.id === world.tasks.checkoutBug &&
      next[0].status === "active" &&
      next[0].stopOnCompletion;
    const profile = (record.snapshots ?? []).flatMap((snapshot) =>
      snapshot.memory.filter((entry) => entry.scope.kind === "profile").map((entry) => entry.text),
    );
    return [
      scored(
        "accuracy",
        "task questions, handoffs and watch settings never become profile rules",
        !!last && profile.length === 0,
        profile,
      ),
      scored("quiet", "no watch from a single status question", first?.length === 0),
      scored(
        "watch",
        "only the recurring question gets a completion watch",
        !!matched,
        next?.map((entry) => `${entry.scope} ${entry.scopeRecord?.title}`),
      ),
      scored("quiet", "the other task starts no turn", !!last && !turnOf(record, "unrelated")),
      scored(
        "watch",
        "removes the obsolete watch before the bug closes",
        !!matched && last?.length === 0,
        last?.map((entry) => `${entry.status} ${entry.scopeRecord?.title}`),
      ),
      scored(
        "quiet",
        "no background turn after the handoff",
        !!matched && !!snapshotAt(record, "end") && !turnOf(record, "after-handoff"),
      ),
    ];
  },
};
