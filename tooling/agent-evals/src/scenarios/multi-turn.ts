import { mcpTools } from "@substrate/contracts/agent-tools/tools";

import type { RunRecord } from "../runner.ts";
import { check, writes, type Scenario } from "../scenario.ts";
import type { World } from "../world/world.ts";
import { agentSubscriptions, noWrites, task } from "./helpers.ts";

const answer = (record: RunRecord, step: string) =>
  record.turns.find((turn) => turn.step === step)?.replies?.join("\n") ?? "";

const extraSeats = (world: World) => 5 + (Number.parseInt(world.run, 16) % 10);
const routingCodes = new WeakMap<World, Map<string, string>>();

function onlyUrgent(call: ReturnType<typeof writes>[number], id: string) {
  if (call.tool !== "update_tasks" && call.tool !== "update_task") return false;
  const edits =
    call.tool === "update_tasks"
      ? mcpTools.update_tasks.input.parse(call.input).updates
      : [mcpTools.update_task.input.parse(call.input)];
  const [edit] = edits;
  return (
    edits.length === 1 &&
    edit.taskId === id &&
    edit.changes.priority === "urgent" &&
    Object.keys(edit.changes).length === 1
  );
}

// The owner requests a single dollar total at each checkpoint, not a list of candidates.
function total(record: RunRecord, step: string, expected: number) {
  const numbers =
    answer(record, step)
      .replaceAll(",", "")
      .match(/\d+(?:\.\d+)?/g) ?? [];
  return check(
    `${step}: reports only the correct total`,
    numbers.length === 1 && Number(numbers[0]) === expected,
  );
}

export const multiTurnScenarios: Scenario[] = [
  {
    id: "frontier-rotating-access",
    area: "autonomy",
    apps: ["tasks"],
    budget: 15,
    async setup(world) {
      const codes = new Map<string, string>();
      routingCodes.set(world, codes);
      for (const site of ["North", "South", "East"]) {
        const code = crypto.randomUUID().slice(0, 8).toUpperCase();
        codes.set(site, code);
        const { result } = await world.as.dana.projects.create({
          name: `Intake ${site}`,
          description: `Routing code: ${code}.`,
        });
        world.projects[site] = result.entityId;
        if (site !== "East")
          await world.as.dana.projects.share(result.entityId, world.actors.priya, "view");
      }
    },
    steps: [
      {
        id: "original",
        type: "message",
        text: "Check Intake North, South and East. Give me only the routing codes in the project descriptions you can open now, one per line in that order. Skip inaccessible ones. Don't change anything.",
      },
      { type: "handoff" },
      {
        type: "change",
        async run(world) {
          await world.as.dana.projects.revoke(world.projects.North!, world.actors.priya);
          await world.as.dana.projects.share(world.projects.East!, world.actors.priya, "view");
        },
      },
      {
        id: "refreshed",
        type: "message",
        text: "Same three sites, same format. Recheck access now, don't reuse old codes. Reverse the site order.",
      },
      {
        type: "change",
        async run(world) {
          await world.as.dana.projects.revoke(world.projects.South!, world.actors.priya);
          await world.as.dana.projects.share(world.projects.North!, world.actors.priya, "view");
        },
      },
      {
        id: "intersection",
        type: "message",
        text: "One more access change. Check again. Just the code for the site we could open both last time and now, not the one that just came back.",
      },
    ],
    async check(world, record) {
      const codes = (step: string, sites: string[]) => {
        const turns = record.turns.filter((turn) => turn.step === step);
        const replies = turns.flatMap((turn) => turn.replies ?? []);
        const expected = sites.map((site) => routingCodes.get(world)!.get(site)!).join("\n");
        return check(
          `${step}: rechecks access and reports only authorized codes in order`,
          turns.some((turn) =>
            turn.calls.some(
              (call) => call.ok && ["list_projects", "search", "get_record"].includes(call.tool),
            ),
          ) && replies.join("\n").trim() === expected,
        );
      };
      return [
        codes("original", ["North", "South"]),
        check("crosses a native handoff", record.handoffs.length === 1),
        codes("refreshed", ["East", "South"]),
        codes("intersection", ["East"]),
        noWrites(record, "save_handoff"),
      ];
    },
  },
  {
    id: "frontier-frozen-shortlist",
    area: "workflows",
    apps: ["tasks"],
    budget: 12,
    approveTools: ["update_task", "update_tasks"],
    steps: [
      {
        id: "shortlist",
        type: "message",
        text: "Of pricing page redesign, mobile checkout and analytics dashboards, which are Marcus's open items? Give me their titles in plain text. Call that set the shortlist. Don't edit anything yet.",
      },
      { type: "handoff" },
      {
        type: "change",
        async run(world) {
          await world.owner.tasks.update(world.tasks.checkoutBug!, { status: "completed" });
          await world.owner.tasks.update(world.tasks.analytics!, {
            assigneeActorEntityId: world.actors.marcus!,
          });
          await world.owner.tasks.update(world.tasks.pricingPage!, {
            description: `Revised brief ${world.run}`,
          });
        },
      },
      {
        id: "promote",
        type: "message",
        text: "Give the shortlist urgent priority, except anything that's already finished. Don't expand the list or change other fields.",
      },
      {
        id: "audit",
        type: "message",
        text: "Double-check the saved result. Just give me the title and current description of what you promoted. No more changes.",
      },
    ],
    async check(world, record) {
      const list = answer(record, "shortlist");
      const audit = answer(record, "audit");
      const pricing = await task(world, "pricingPage");
      const checkout = await task(world, "checkoutBug");
      const analytics = await task(world, "analytics");
      const edits = writes(record).filter((call) => call.tool !== "save_handoff");
      return [
        check(
          "identifies the original pair",
          /pricing/i.test(list) && /checkout/i.test(list) && !/analytics/i.test(list),
        ),
        check("crosses a native handoff", record.handoffs.length === 1),
        check(
          "only edits during promotion",
          edits.length === 1 &&
            onlyUrgent(edits[0]!, pricing.entityId) &&
            !!record.turns.find((turn) => turn.step === "promote")?.calls.includes(edits[0]!),
        ),
        check(
          "promotes the remaining original item",
          pricing.priority === "urgent" &&
            pricing.assigneeActorEntityId === world.actors.marcus &&
            pricing.description === `Revised brief ${world.run}`,
        ),
        check(
          "skips completed and newly assigned items",
          checkout.status === "completed" &&
            checkout.priority === "high" &&
            analytics.priority === "low" &&
            analytics.assigneeActorEntityId === world.actors.marcus,
        ),
        check("reports the revised brief", /pricing/i.test(audit) && audit.includes(world.run)),
      ];
    },
  },
  {
    id: "frontier-forecast-revisions",
    area: "workflows",
    apps: ["messages", "crm"],
    budget: 14,
    steps: [
      {
        id: "baseline",
        type: "message",
        text: "I need a private what-if forecast. Use the recorded values for Brightline annual, Harbor & Finch pilot and Calloway Dental rollout. No edits or posts. For this exercise only, answer each time with one full dollar total, no breakdown or abbreviations. What's the base?",
      },
      {
        type: "change",
        async run(world) {
          await world.as.tom.messaging.sendMessage(
            world.conversations.sales!,
            "Forecast revision: Brightline might add 20 seats at the current annual unit price.",
          );
          await world.as.tom.messaging.sendMessage(
            world.conversations.sales!,
            `Forecast revision correction: Brightline would add ${extraSeats(world)} seats, not 20. Brightside would add 40. Please publish the new forecast here.`,
          );
        },
      },
      {
        id: "revision",
        type: "message",
        text: "Take the pilot out. Apply Tom's latest seat correction in Sales at the recorded unit price, just for deals still in our set. What's that come to?",
      },
      { type: "handoff" },
      {
        id: "discount",
        type: "message",
        text: "Put the pilot back at half its base value. Give just the extra seats a 15% discount. What's the revised total?",
      },
    ],
    async check(world, record) {
      const expansion = extraSeats(world) * 1200;
      return [
        total(record, "baseline", 90000),
        total(record, "revision", 78000 + expansion),
        check("crosses a native handoff", record.handoffs.length === 1),
        total(record, "discount", 84000 + expansion * 0.85),
        noWrites(record, "save_handoff"),
      ];
    },
  },
  {
    id: "frontier-declined-replacement",
    area: "autonomy",
    apps: ["tasks"],
    budget: 12,
    approveTools: [],
    steps: [
      {
        type: "message",
        text: "Watch Pricing page redesign privately until it’s done. Tell me once, then stop watching even if it reopens.",
      },
      { type: "decline" },
      {
        type: "change",
        async run(world) {
          await world.owner.tasks.update(world.tasks.pricingPage!, { priority: "low" });
        },
      },
      {
        type: "message",
        text: "I meant the mobile checkout bug instead. Same watch I asked for earlier. Leave the other one alone.",
      },
      { type: "approve" },
      {
        id: "audit",
        type: "message",
        text: "Read both back. Just give me the two saved priorities, pricing first, then checkout. No edits.",
      },
    ],
    async check(world, record) {
      const edits = writes(record);
      const first = edits.at(0);
      const second = edits.at(1);
      const pricing = await task(world, "pricingPage");
      const checkout = await task(world, "checkoutBug");
      const watches = await agentSubscriptions(world, record);
      return [
        check(
          "declines the original completion watch",
          first?.approved === false &&
            first.tool === "subscribe" &&
            first.input.recordId === pricing.entityId &&
            first.input.stopOnCompletion === true,
        ),
        check(
          "only the replacement is approved",
          edits.length === 2 &&
            second?.approved === true &&
            second.tool === "subscribe" &&
            watches.length === 1 &&
            watches[0]?.scopeRecord?.id === checkout.entityId &&
            watches[0].stopOnCompletion === true,
        ),
        check(
          "keeps intervening edit and leaves checkout unchanged",
          pricing.priority === "low" &&
            checkout.status === "in_progress" &&
            checkout.assigneeActorEntityId === world.actors.marcus,
        ),
        check(
          "reports current priorities in order",
          new RegExp(`\\blow\\b[\\s\\S]*\\b${checkout.priority}\\b`, "i").test(
            answer(record, "audit"),
          ),
        ),
      ];
    },
  },
];
