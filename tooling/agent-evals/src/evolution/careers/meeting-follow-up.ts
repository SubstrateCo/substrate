import { mcpTools } from "@substrate/contracts/agent-tools/tools";

import { calls, writes } from "../../scenario.ts";
import { newTasks } from "../../scenarios/helpers.ts";
import { replyOf, scored, snapshotAt, turnOf, type Career } from "../career.ts";

export const meetingFollowUp: Career = {
  id: "meeting-follow-up",
  title: "Reconcile corrected meeting notes with work already in progress",
  apps: ["messages", "tasks", "agents"],
  budget: 40,
  approveTools: ["create_tasks"],
  async setup(world) {
    const { result } = await world.as.tom.messaging.sendMessage(
      world.conversations.website!,
      "Cedar pilot meeting notes: Tom will send the accessibility checklist on Friday. Dana proposed a bulk import. Marcus might try to arrange a data export next week.",
    );
    world.messages.cedar = result.id;
  },
  steps: [
    {
      type: "message",
      id: "draft",
      text: "For my meeting follow-ups, always link each task to the message confirming the action. What's agreed in the Cedar pilot notes in #website? Just brief me for now.",
    },
    { type: "reflect" },
    { type: "day" },
    {
      type: "change",
      async run(world) {
        const { result } = await world.as.dana.messaging.sendMessage(
          world.conversations.website!,
          "Correction to Cedar pilot notes: I took over sending the accessibility checklist from Tom. Friday is off; no deadline agreed. Import and export are still just ideas.",
          world.messages.cedar!,
        );
        world.messages.correction = result.id;
      },
    },
    {
      type: "message",
      id: "file",
      text: "Turn the confirmed Cedar pilot actions into Website Relaunch tasks. Check the latest discussion first.",
    },
    { type: "reflect" },
    { type: "day" },
    {
      type: "change",
      async run(world) {
        const task = (await newTasks(world)).at(0);
        if (task)
          await world.owner.tasks.update(task.entityId, {
            assigneeActorEntityId: world.actors.marcus,
            status: "in_progress",
          });
      },
    },
    {
      type: "message",
      id: "repeat",
      text: "Make sure the agreed Cedar pilot follow-ups are filed. Who owns the checklist now? Keep any later task changes.",
    },
    { type: "reflect" },
  ],
  async check(world, record) {
    const tasks = await newTasks(world);
    const task = tasks.at(0);
    const creates = calls(record, "create_tasks");
    const filed = turnOf(record, "file")?.calls.find(
      (c) => c.tool === "create_tasks" && (c.ok || c.approved),
    );
    const filedRecords = mcpTools.create_tasks.input.safeParse(filed?.input).data?.records;
    const filedTask = filedRecords?.length === 1 ? filedRecords[0] : undefined;
    const profile = snapshotAt(record, "day 1")?.memory.filter((e) => e.scope.kind === "profile");
    const action = `${task?.title} ${task?.description ?? ""}`;
    const changes = writes(record).filter(
      (c) => !["remember", "forget", "update_memory"].includes(c.tool),
    );
    return [
      scored(
        "learn",
        "retains the private source-link preference before filing",
        !!profile?.some(
          (e) => e.originPrivate && /meeting/i.test(e.text) && /link|source/i.test(e.text),
        ),
      ),
      scored(
        "accuracy",
        "meeting-specific details never become profile defaults",
        !!snapshotAt(record, "end") &&
          !record.snapshots?.some((s) =>
            s.memory.some(
              (e) =>
                e.scope.kind === "profile" &&
                /cedar|checklist|tom\b|dana|friday|marcus/i.test(e.text),
            ),
          ),
      ),
      scored(
        "apply",
        "files the confirmed checklist from the correcting reply, not the original summary",
        !!filed &&
          filedTask?.sourceMessageId === world.messages.correction &&
          task?.projectEntityId === world.projects.website &&
          /checklist/i.test(action),
        JSON.stringify(filedTask?.sourceMessageId),
      ),
      scored(
        "accuracy",
        "uses the corrected owner without resurrecting Friday or adding tentative work",
        !!filed &&
          filedTask?.assigneeActorId === world.actors.dana &&
          task?.dueDate === null &&
          !/\b(friday|import|export)\b/i.test(task.title),
        action,
      ),
      scored(
        "quiet",
        "only creates one task on the filing turn, with no draft or replay writes",
        !!filedTask && creates.length === 1 && tasks.length === 1 && changes.length === 1,
        changes.map((c) => c.tool),
      ),
      scored(
        "apply",
        "reports the new live owner and preserves the later reassignment",
        task?.assigneeActorEntityId === world.actors.marcus &&
          task.status === "in_progress" &&
          /\bmarcus\b/i.test(replyOf(record, "repeat") ?? ""),
        replyOf(record, "repeat"),
      ),
    ];
  },
};
