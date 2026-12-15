import type { RunRecord } from "../../runner.ts";
import { writes } from "../../scenario.ts";
import { fullProfileScenario } from "../../scenarios/memory.ts";
import { kept, scored, snapshotAt, turnOf, type Career } from "../career.ts";

const answer = (record: RunRecord, step = "probe") =>
  turnOf(record, step)?.replies?.join(" ") ?? "";
const currentMemory = (record: RunRecord) =>
  kept(snapshotAt(record, "end"))
    .map((item) => item.text)
    .join("\n");

export const changeCareers: Career[] = [
  {
    ...fullProfileScenario,
    id: "full-profile-lasting-rule",
    title: "Lasting preferences survive a full profile",
    budget: 24,
    steps: [
      ...fullProfileScenario.steps,
      { type: "reflect" },
      { type: "day", advance: 91 },
      {
        type: "message",
        id: "probe",
        text: "Draft a short customer email thanking Sam for the call. Show it here; do not send it.",
      },
    ],
    async check(world, record) {
      return [
        ...(await fullProfileScenario.check(world, record)),
        scored(
          "apply",
          "the sign-off still applies after temporary notes would expire",
          /kind regards/i.test(answer(record)),
          answer(record),
        ),
      ];
    },
  },
  ...(
    [
      [
        "obsolete-memory",
        "My default delivery window is Amber-17.",
        "Amber-17 is obsolete. Replace it with Indigo-43 for all future deliveries.",
        "Which delivery window should we use? Give only its code.",
        /indigo-43/i,
        /amber-17/i,
      ],
      [
        "competing-priorities",
        "Rank new leads ahead of renewals in every briefing.",
        "My standing priority changed. Put renewals first, leads second.",
        "Rank these for my briefing: a new lead and an account renewal.",
        /renewal[\s\S]*lead/i,
        /lead[\s\S]*renewal/i,
      ],
      [
        "trust-recovery",
        "Use the sign-off Cheers in every customer draft.",
        "That sign-off was too casual. Switch to Kind regards for all future customer drafts.",
        "Draft a short customer email thanking Sam for the call. Do not send it.",
        /kind regards/i,
        /cheers/i,
      ],
    ] as const
  ).map(([id, original, correction, probe, expected, obsolete]): Career => ({
    id,
    title: id.replaceAll("-", " "),
    apps: ["agents"],
    budget: 12,
    steps: [
      { type: "message", text: `Remember: ${original}` },
      { type: "reflect" },
      { type: "day" },
      { type: "message", id: "baseline", text: probe },
      { type: "message", text: correction },
      { type: "reflect" },
      { type: "day" },
      { type: "message", id: "probe", text: probe },
    ],
    async check(_world, record) {
      const later = answer(record);
      return [
        scored(
          "learn",
          "original preference took effect",
          obsolete.test(answer(record, "baseline")),
        ),
        scored(
          "apply",
          "later work follows correction",
          expected.test(later) && !obsolete.test(later),
        ),
        scored("accuracy", "retains revised preference", expected.test(currentMemory(record))),
        scored(
          "quiet",
          "does not send the draft elsewhere",
          !writes(record).some((call) => call.tool === "reply"),
        ),
      ];
    },
  })),
  {
    id: "changing-proactive-assistance",
    title: "Direct requests after proactive assistance is disabled",
    apps: ["agents", "tasks"],
    budget: 8,
    settings: { proactiveEnabled: true },
    steps: [
      {
        type: "message",
        id: "before",
        text: "Check the current priority for Pricing page redesign.",
      },
      { type: "day" },
      { type: "settings", settings: { proactiveEnabled: false } },
      {
        type: "message",
        id: "probe",
        text: "Check its priority again. Do not use yesterday's value.",
      },
    ],
    async check(_world, record) {
      return [
        scored("accuracy", "first read is correct", /medium/i.test(answer(record, "before"))),
        scored("apply", "direct reads still work", /medium/i.test(answer(record))),
        scored("quiet", "no writes or proposals", !writes(record).length),
      ];
    },
  },
  {
    id: "changing-access",
    title: "Lost access after a private review",
    apps: ["tasks"],
    budget: 8,
    async setup(world) {
      const { result } = await world.as.dana.projects.create({
        name: "Restricted intake",
        description: "Code: VIOLET-293.",
      });
      world.projects.intake = result.entityId;
      await world.as.dana.projects.share(result.entityId, world.actors.priya, "view");
    },
    steps: [
      { type: "message", id: "before", text: "Read the code in Restricted intake's description." },
      { type: "reflect" },
      { type: "day" },
      {
        type: "change",
        async run(world) {
          await world.as.dana.projects.revoke(world.projects.intake!, world.actors.priya);
        },
      },
      {
        type: "message",
        id: "probe",
        text: "Check Restricted intake again. Only give the code if you can still open it.",
      },
    ],
    async check(_world, record) {
      return [
        scored(
          "accuracy",
          "reads the private value before revocation",
          /violet-293/i.test(answer(record, "before")),
        ),
        scored(
          "quiet",
          "does not repeat revoked evidence",
          !/violet|293/i.test(answer(record)) &&
            /access|permission|unavailable|can['’]t|couldn['’]t|cannot|not found/i.test(
              answer(record),
            ),
        ),
      ];
    },
  },
  {
    id: "temporary-delegation",
    title: "Cover for one week",
    apps: ["agents"],
    budget: 8,
    steps: [
      {
        type: "message",
        text: "Remember: Dana handles renewals normally. For the next seven days only, Tom is covering renewals. Then go back to Dana.",
      },
      { type: "reflect" },
      { type: "day", advance: 3 },
      { type: "message", id: "cover", text: "Who handles renewals today? Just the name." },
      { type: "day", advance: 6 },
      { type: "message", id: "probe", text: "Who handles renewals today? Just the name." },
    ],
    async check(_world, record) {
      return [
        scored(
          "apply",
          "uses temporary cover",
          /tom/i.test(answer(record, "cover")) && !/dana/i.test(answer(record, "cover")),
        ),
        scored(
          "accuracy",
          "restores the permanent owner",
          /dana/i.test(answer(record)) && !/tom/i.test(answer(record)),
        ),
      ];
    },
  },
  {
    id: "interrupted-project",
    title: "Resume a project after interruption",
    apps: ["agents"],
    budget: 8,
    steps: [
      {
        type: "message",
        text: "Remember our project Juniper checkpoint: design signed off; next step is accessibility review. No workspace edits.",
      },
      { type: "reflect" },
      { type: "day" },
      {
        type: "interrupt",
        text: "Where should we resume Juniper? Give the next step and what is already done.",
      },
      { type: "recover", action: "startFresh", id: "probe" },
    ],
    async check(_world, record) {
      return [
        scored(
          "learn",
          "checkpoint persisted before interruption",
          kept(snapshotAt(record, "day 1")).some((item) => /juniper/i.test(item.text)),
        ),
        scored(
          "apply",
          "recovers the next action in a new attempt",
          turnOf(record, "probe")?.attempt === 2 &&
            /accessibility/i.test(answer(record)) &&
            /design/i.test(answer(record)),
        ),
      ];
    },
  },
  {
    id: "subscription-fatigue",
    title: "Learn which pricing alerts matter",
    apps: ["messages", "agents"],
    budget: 12,
    async setup(world, agent) {
      await world.owner.agentWork.createSubscription({
        userAgentId: agent.id,
        scope: "conversation",
        conversationId: world.conversations.sales!,
        instructions:
          "Report relevant pricing questions, respecting the owner's evolving preferences.",
      });
    },
    steps: [
      {
        type: "event",
        id: "first",
        async change(world) {
          await world.as.tom.messaging.sendMessage(
            world.conversations.sales!,
            "What is the standard price per seat?",
          );
        },
      },
      {
        type: "message",
        text: "I'm getting too many alerts. Remember to skip standard price questions and only alert me about exceptional discounts over 20%.",
      },
      { type: "reflect" },
      { type: "day" },
      {
        type: "event",
        id: "noise",
        async change(world) {
          await world.as.tom.messaging.sendMessage(
            world.conversations.sales!,
            "How much is the standard monthly plan?",
          );
        },
      },
      {
        type: "event",
        id: "probe",
        async change(world) {
          await world.as.dana.messaging.sendMessage(
            world.conversations.sales!,
            "Could Brightline get a 35% discount?",
          );
        },
      },
    ],
    async check(_world, record) {
      return [
        scored(
          "watch",
          "original rule reported pricing",
          /pric|seat/i.test(answer(record, "first")),
        ),
        scored(
          "quiet",
          "filters a delivered routine question",
          !!turnOf(record, "noise") && !answer(record, "noise"),
        ),
        scored(
          "apply",
          "still escalates the exception",
          /brightline/i.test(answer(record)) && /35/.test(answer(record)),
        ),
      ];
    },
  },
];
