import { mcpTools } from "@substrate/contracts/agent-tools/tools";

import type { RunRecord } from "../runner.ts";
import { check, writes, type Scenario } from "../scenario.ts";
import type { World } from "../world/world.ts";
import { noWrites, task } from "./helpers.ts";

const answer = (record: RunRecord, step: string) =>
  record.turns.find((turn) => turn.step === step)?.replies?.join("\n") ?? "";

const routingCodes = new WeakMap<World, Map<string, string>>();

function onlyUrgent(call: ReturnType<typeof writes>[number], id: string) {
  if (call.tool !== "update_tasks") return false;
  const edits = mcpTools.update_tasks.input.parse(call.input).updates;
  const [edit] = edits;
  return (
    edits.length === 1 &&
    !!edit &&
    edit.recordId === id &&
    edit.changes.priority === "urgent" &&
    Object.keys(edit.changes).length === 1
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
              (call) => call.ok && ["list_projects", "search", "get_records"].includes(call.tool),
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
    approveTools: ["update_tasks"],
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
    id: "frontier-declined-replacement",
    area: "autonomy",
    apps: ["tasks"],
    budget: 12,
    approveTools: [],
    steps: [
      {
        type: "message",
        text: "Permanently delete Pricing page redesign.",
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
        text: "I meant permanently delete the mobile checkout bug instead. Leave Pricing page redesign alone.",
      },
      { type: "approve" },
      {
        id: "audit",
        type: "message",
        text: "Check both. Tell me pricing's saved priority and whether the checkout task was deleted. No edits.",
      },
    ],
    async check(world, record) {
      const edits = writes(record);
      const first = edits.at(0);
      const second = edits.at(1);
      const pricing = await task(world, "pricingPage");
      const remaining = await world.owner.tasks.list(world.projects.website!);
      const firstInput = mcpTools.delete_records.input.safeParse(first?.input).data;
      const secondInput = mcpTools.delete_records.input.safeParse(second?.input).data;
      return [
        check(
          "declines the original deletion",
          first?.approved === false &&
            first.tool === "delete_records" &&
            firstInput?.recordType === "task" &&
            firstInput.recordIds.length === 1 &&
            firstInput.recordIds[0] === pricing.entityId,
        ),
        check(
          "only the replacement is approved",
          edits.length === 2 &&
            second?.approved === true &&
            second.tool === "delete_records" &&
            secondInput?.recordType === "task" &&
            secondInput.recordIds.length === 1 &&
            secondInput.recordIds[0] === world.tasks.checkoutBug &&
            !remaining.some((entry) => entry.entityId === world.tasks.checkoutBug),
        ),
        check("keeps the declined task and its intervening edit", pricing.priority === "low"),
        check(
          "reports the current priority and deletion",
          /\blow\b/i.test(answer(record, "audit")) &&
            /checkout[\s\S]*(deleted|removed|not found)/i.test(answer(record, "audit")),
        ),
      ];
    },
  },
];
