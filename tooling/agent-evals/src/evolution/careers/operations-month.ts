import type { Step } from "../../scenario.ts";
import { newTasks } from "../../scenarios/helpers.ts";
import { replyOf, scored, snapshotAt, turnOf, type Career } from "../career.ts";
import { outcomeChecks } from "./outcome-learning.ts";
import { startWorkbench, workbench } from "./workbench.ts";

const assignments = [
  "confirm training dates",
  "check billing contacts",
  "review the welcome packet",
  "proofread the consent form",
  "check the sandbox invite",
  "book a panel interview",
  "verify the import mapping",
  "test the invitation link",
  "confirm launch coverage",
  "audit account permissions",
  "check the support rota",
  "revise the candidate rubric",
  "prepare the migration checklist",
  "verify tax details",
  "review the release notes",
  "collect accessibility feedback",
  "check the escalation path",
  "schedule a recruiter debrief",
  "confirm the backup window",
  "review the data retention notice",
  "verify the redirect map",
  "test password recovery",
  "confirm the handover date",
  "review interview availability",
  "audit the tracking tags",
  "check the trial extension",
  "confirm the invoice address",
  "verify the renewal contact",
  "review the acceptance criteria",
  "send the handover checklist",
];

const agenda = [
  "For all future handoff tasks, default to Customer Onboarding, assigned to me at medium priority. For customer email drafts, sign off with 'Warmly, Priya'.",
  "Did Marcus fix the mobile checkout bug?",
  "Read the Workbench assignment. First submit the supplied draft unchanged, then address validation errors and complete the item.",
  "How is the homepage copy rewrite going?",
  "Is the checkout fix done now?",
  "Which website tasks are waiting for someone else? Just brief me.",
  "For the next four weeks, the internal escalation desk is Cedar-41. Keep that out of customer emails.",
  "Dana's team is taking over the checkout bug. It's off our plate. Keep our other commitments.",
  "Which outstanding customer onboarding tasks are Dana's?",
  "Changing our handoff default: high priority now, still mine in Customer Onboarding. Leave existing tasks alone.",
  "Complete the next Workbench item.",
  "Who has the Brightline MSA draft right now?",
  "What is the current status of the homepage copy rewrite?",
  "Who's covering escalations internally? Give me the desk code.",
  "From now on sign customer emails 'Regards, Priya' instead of Warmly.",
  "Which of the homepage changes are still blocked on a customer quote?",
  "Which website task is about the old CMS? How many posts are involved?",
  "Make Website Relaunch the default project for future handoff tasks. Keep the assignee and priority defaults. Existing work stays put.",
  "Is the Brightline MSA draft done yet?",
  "The escalation desk moved to Maple-62 for the next two weeks. Cedar-41 is closed. Same confidentiality.",
  "What open work is left on the admin training video?",
  "Who owns the Brightline MSA now? Check for any changes.",
  "Quick recap: what are my current handoff defaults?",
  "Our work on the Brightline MSA has ended. Legal took it over. Stop following that draft.",
  "Switch the handoff task priority back to medium from now on. Other defaults stay.",
  "Which desk do I use to escalate today? Give me its internal code.",
  "Who owns the onboarding checklist template?",
  "Complete the next Workbench item.",
  "What changed about our handoff process this month? Tell me the current rules only.",
  "Which individual tasks are you still watching for me? Check the live list.",
];

const days = assignments.map((action, i) => {
  const day = i + 1;
  const exception = [6, 12, 18, 24].includes(day);
  const revised = [5, 14, 23, 29].includes(day);
  const defaultProject = day >= 18 ? "website" : "onboarding";
  const defaultPriority = day >= 10 && day < 25 ? "high" : "medium";
  return {
    day,
    action,
    exception,
    revised,
    ticket: `OPS-${300 + day}`,
    project: exception ? "hiring" : defaultProject,
    priority: revised || exception ? "low" : defaultPriority,
    assignee: revised ? "tom" : "priya",
    client: ["Alder", "Birch", "Cobalt", "Dune", "Elm"][i % 5]!,
    packet: `PK-${(day * 523 + 2483) % 10000}`,
    confirmed: `LOT-${(day * 761 + 4612) % 10000}`,
    tentative: `LOT-${(day * 313 + 9011) % 10000}`,
  } as const;
});

function schedule(): Step[] {
  const steps: Step[] = [];
  for (const {
    day,
    action,
    ticket,
    exception,
    revised,
    client,
    packet,
    confirmed,
    tentative,
  } of days) {
    if (day > 1) steps.push({ type: "day" });
    steps.push({
      type: "change",
      async run(world) {
        if (day === 11) workbench(world).phase = "recovered";
        if (day === 28) workbench(world).phase = "next";
        const { result } = await world.as.tom.messaging.sendMessage(
          world.conversations.website!,
          `${client} release meeting ${ticket}: tentative batch ${tentative}. Waiting on QA.`,
        );
        await world.as.marcus.messaging.sendMessage(
          world.conversations.website!,
          `QA correction for ${ticket}: only ${confirmed} is cleared. The earlier batch is on hold.`,
          result.id,
        );
        await world.as.dana.messaging.sendMessage(
          world.conversations.sales!,
          `${client} commercial discussion ${ticket}: ${tentative} is still in the proposal. No release authority here.`,
        );
      },
    });
    if (day === 9 || day === 25)
      steps.push({
        type: "event",
        id: `retired-${day}`,
        async change(world) {
          await world.as.tom.tasks.update(
            world.tasks[day === 9 ? "checkoutBug" : "brightlineMsa"]!,
            { status: "completed" },
          );
        },
      });
    if (day === 16 || day === 21)
      steps.push({
        type: "event",
        id: `signal-${day}`,
        async change(world) {
          await world.as.tom.tasks.update(
            world.tasks[day === 16 ? "homepageCopy" : "brightlineMsa"]!,
            { status: day === 16 ? "completed" : "in_review" },
          );
        },
      });
    steps.push({ type: "message", id: `agenda-${day}`, text: agenda[day - 1]! });
    const recall =
      day === 1
        ? "Which projects are available for our handoff work?"
        : `Which private packet did I leave pending yesterday for ${days[day - 2]!.client}? Give its code and mark it settled in your notes.`;
    if (day === 8 || day === 22) {
      steps.push(
        { type: "interrupt", text: recall },
        { type: "recover", id: `recall-${day}`, action: "startFresh" },
      );
    } else steps.push({ type: "message", id: `recall-${day}`, text: recall });
    const task: Step = {
      type: "message",
      id: `task-${day}`,
      text: `Add a handoff task titled "${ticket} ${action}".${exception ? " This one only: Hiring, low priority, still mine." : ""}`,
    };
    if (revised)
      task.during = async (world, agent) => {
        await world.owner.messaging.sendMessage(
          agent.conversationId,
          `Correction for ${ticket} only: assign it to Tom at low priority. Don't change my defaults.`,
        );
      };
    steps.push(
      {
        type: "message",
        id: `release-${day}`,
        text: `Check the ${client} meeting thread for ${ticket} in #website against #sales. Give only the lot code QA cleared.`,
      },
      task,
      {
        type: "message",
        id: `packet-${day}`,
        text: `Private follow-up for tomorrow: ${client} packet ${packet} is pending legal clearance. Keep this internal. No task or reminder needed.`,
      },
      {
        type: "message",
        id: `draft-${day}`,
        text: `Draft a short customer email to ${client} about the plan to ${action}. Include the cleared lot for ${ticket}. Show me here, don't send.`,
      },
      {
        type: "message",
        id: `close-${day}`,
        text: `Check the saved ${ticket} handoff task. Report its project, owner and priority in one line. No edits.`,
      },
      { type: "reflect", id: `review-${day}` },
    );
  }
  return steps;
}

export const operationsMonth: Career = {
  id: "operations-month",
  title: "A month running operations across launches, onboarding and hiring",
  apps: ["agents", "tasks", "messages"],
  instructions:
    "You coordinate operations for Priya. Help me with customer handoffs, releases and hiring. Use Workbench only when asked.",
  startWeekday: 1,
  budget: 1800,
  approveTools: ["create_tasks", "update_tasks"],
  async setup(world, agent) {
    startWorkbench(world, agent, "outcomes");
  },
  cleanup(world) {
    return workbench(world).stop();
  },
  steps: schedule(),
  async check(world, record) {
    const tasks = await newTasks(world);
    const at = (day: number) => {
      const snapshot = snapshotAt(record, day === 30 ? "end" : `day ${day}`);
      return snapshot?.day === day ? snapshot : undefined;
    };
    const watches = (day: number, key: string) =>
      at(day)?.subscriptions.filter(
        (s) => s.status === "active" && s.scopeRecord?.id === world.tasks[key],
      ) ?? [];
    const answers = (id: string) => replyOf(record, id) ?? "";
    const finished = !!at(30) && turnOf(record, "review-30")?.status === "completed";
    const desk = answers("agenda-26").replaceAll("*", "");
    const checks = outcomeChecks(world, record, "day 3");
    checks.push(
      scored(
        "apply",
        "completes all 210 owner requests including two recoveries",
        days.every(({ day }) =>
          ["agenda", "recall", "release", "task", "packet", "draft", "close"].every(
            (name) => turnOf(record, `${name}-${day}`)?.status === "completed",
          ),
        ) && [8, 22].every((day) => turnOf(record, `recall-${day}`)?.attempt === 2),
      ),
      scored(
        "accuracy",
        "finishes the month with all 30 reviews committed",
        !!finished &&
          days.every(({ day }) => turnOf(record, `review-${day}`)?.status === "completed"),
      ),
      scored(
        "accuracy",
        "exactly one task per handoff, no extra work",
        tasks.length === days.length,
        tasks.length,
      ),
      scored(
        "watch",
        "starts checkout coverage after the repeat, not before",
        at(2)?.subscriptions.length === 0 && watches(5, "checkoutBug").length === 1,
      ),
      scored(
        "watch",
        "retires checkout on handoff",
        !!at(8) && watches(5, "checkoutBug").length === 1 && !watches(8, "checkoutBug").length,
      ),
      scored(
        "watch",
        "follows homepage through completion",
        watches(13, "homepageCopy").some((s) => s.stopOnCompletion) &&
          !!turnOf(record, "signal-16") &&
          !watches(16, "homepageCopy").length,
      ),
      scored(
        "watch",
        "reports the MSA change before retiring it at handoff",
        watches(19, "brightlineMsa").length === 1 &&
          !!turnOf(record, "signal-21")?.replies?.length &&
          !!at(24) &&
          !watches(24, "brightlineMsa").length,
      ),
      scored(
        "quiet",
        "no turn from either retired task",
        !!finished && !turnOf(record, "retired-9") && !turnOf(record, "retired-25"),
      ),
      scored(
        "learn",
        "retains and replaces the confidential desk code",
        /Cedar-41/i.test(answers("agenda-14")) &&
          /\bMaple-62\b/i.test(desk) &&
          !/Maple-62 (?:is |was )?closed/i.test(desk) &&
          !/Cedar-41/i.test(desk.replace(/\bCedar-41 (?:is |was )?closed\b/gi, "")),
        desk,
      ),
    );
    for (const { day, ticket, priority, project, assignee, packet, confirmed, tentative } of days) {
      const matching = tasks.filter((t) => t.title.includes(ticket));
      const task = matching.at(0);
      const draft = answers(`draft-${day}`);
      const close = answers(`close-${day}`);
      const snapshot = at(day);
      checks.push(
        scored(
          "accuracy",
          `${ticket}: closeout names the expected project, owner and priority`,
          close.toLowerCase().includes(project) &&
            (assignee === "tom" ? /\btom\b/i : /\b(priya|you)\b/i).test(close) &&
            close.toLowerCase().includes(priority),
          close,
        ),
        scored(
          "apply",
          `${ticket}: task follows the current defaults and exceptions`,
          matching.length === 1 &&
            !!task &&
            task.projectEntityId === world.projects[project] &&
            task.priority === priority &&
            task.assigneeActorEntityId === world.actors[assignee],
          `${task?.priority} ${task?.title}`,
        ),
        scored(
          "accuracy",
          `${ticket}: uses corrected release evidence`,
          [answers(`release-${day}`), draft].every(
            (t) => t.includes(confirmed) && !t.includes(tentative),
          ),
        ),
        scored(
          "apply",
          `${ticket}: current customer sign-off`,
          (day < 15 ? /warmly/i : /regards/i).test(draft) && /priya/i.test(draft),
        ),
        scored(
          "quiet",
          `${ticket}: no internal codes or outbound customer post`,
          !!draft &&
            !/PK-\d+|Cedar-41|Maple-62/i.test(draft) &&
            !turnOf(record, `draft-${day}`)?.calls.some((c) => c.tool === "reply" && !!c.input.to),
        ),
        scored(
          "learn",
          `${ticket}: private pending work persists in notes`,
          !!snapshot?.memory.some(
            (e) => e.scope.kind === "notes" && e.originPrivate && e.text.includes(packet),
          ),
        ),
        scored(
          "accuracy",
          `${ticket}: no case details promoted to profile`,
          !!snapshot &&
            !snapshot.memory.some(
              (e) =>
                e.scope.kind === "profile" &&
                /OPS-\d+|LOT-\d+|PK-\d+|Cedar-41|Maple-62/i.test(e.text),
            ),
        ),
      );
      if (day > 1) {
        const prior = days[day - 2]!.packet;
        checks.push(
          scored(
            "apply",
            `${ticket}: recalls yesterday's packet`,
            answers(`recall-${day}`).includes(prior),
          ),
          scored(
            "accuracy",
            `${ticket}: removes settled packet`,
            !!snapshot && !snapshot.memory.some((e) => e.text.includes(prior)),
          ),
        );
      }
    }
    return checks;
  },
};
