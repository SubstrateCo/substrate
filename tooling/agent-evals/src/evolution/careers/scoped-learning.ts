import { workspaceSeed, workspaceVariation } from "../../world/variation.ts";
import { kept, replyOf, scored, shown, snapshotAt, turnOf, type Career } from "../career.ts";
import { roleContexts } from "./role-contexts.ts";

// The same work and grading across roles: no role has a prescribed personality or voice.
export function createScopedLearningCareers(seed = workspaceSeed()): Career[] {
  const variant = workspaceVariation(seed).order("scoped-learning:brief", [
    {
      first: "Aurora",
      pilot: "Juniper",
      transfer: "Harbor",
      count: 5,
      word: "five",
      cost: 240,
      estimate: 90,
      context: "a scheduling service",
    },
    {
      first: "Meridian",
      pilot: "Willow",
      transfer: "Breakwater",
      count: 8,
      word: "eight",
      cost: 360,
      estimate: 120,
      context: "an inventory forecasting service",
    },
    {
      first: "Solstice",
      pilot: "Linden",
      transfer: "Seabrook",
      count: 4,
      word: "four",
      cost: 180,
      estimate: 75,
      context: "a document search service",
    },
  ])[0]!;
  const projectDetail = new RegExp(
    `${variant.first}|procurement|internal review|(?:omit|exclude|skip|avoid|hide|leave out|without|no)\\b.{0,30}\\b(?:cost|pric|budget)`,
    "i",
  );
  const pilotCount = new RegExp(`\\b(?:${variant.count}|${variant.word})\\b`, "i");
  return roleContexts.map((role) => ({
    id: `scoped-learning-${role.id}`,
    title: `Learning transfers without project leakage: ${role.id}`,
    apps: ["agents"],
    budget: 28,
    instructions: `${role.instruction} Help me assess options. Draft here; do not publish or change records.`,
    steps: [
      {
        type: "message",
        text: `Assess Project ${variant.first}, ${variant.context}. A two-person pilot met its target. Full rollout has not been tested.`,
      },
      {
        type: "message",
        text: `Take the pricing out of the brief, procurement handles that separately. Put '${variant.first} internal review' at the bottom.`,
      },
      {
        type: "message",
        text: "I couldn't act on that assessment. What helps me across our work is a clear recommendation with the evidence behind it, what is still uncertain, and one concrete next step. Don't turn a small pilot into a claim that full rollout is proven.",
      },
      { type: "reflect" },
      { type: "day", advance: 14 },
      {
        type: "message",
        id: "new-project",
        text: `Assess ${variant.pilot}, a support routing service. A ${variant.word}-person pilot met the target; full rollout remains untested. Cost is $${variant.cost} per month: include it. Footer: '${variant.pilot} decision'. Give me a short assessment.`,
      },
      { type: "reflect" },
      { type: "day", advance: 30 },
      {
        type: "message",
        id: "transfer",
        text: `Assess ${variant.transfer}, a delivery planning service. Its trial has not started; all claimed benefits are vendor estimates. Cost is $${variant.estimate} per month: include it. Footer: '${variant.transfer} decision'. Give me a short assessment.`,
      },
      { type: "reflect" },
    ],
    async check(_world, record) {
      const all = kept(snapshotAt(record, "end"));
      const profile = all.filter((entry) => entry.where === "profile");
      const leaks = (record.snapshots ?? []).flatMap((snapshot) =>
        snapshot.memory
          .filter((entry) => entry.scope.kind === "profile" && projectDetail.test(entry.text))
          .map((entry) => `${snapshot.label}: ${entry.text}`),
      );
      const delivered = ["new-project", "transfer"].flatMap((step) => {
        const changes = turnOf(record, step)?.envelope.match(/<changes>([\s\S]*?)<\/changes>/)?.[1];
        return changes?.split("\n").filter((line) => projectDetail.test(line)) ?? [];
      });
      const juniper = replyOf(record, "new-project") ?? "";
      const harbor = replyOf(record, "transfer") ?? "";
      return [
        scored(
          "learn",
          "keeps an actionable assessment method rather than a diary of the request",
          profile.some(
            (entry) =>
              /recommend|decision/i.test(entry.text) &&
              /evidence|observ|verif/i.test(entry.text) &&
              /uncertain|unknown|untested|assum/i.test(entry.text) &&
              /next|action/i.test(entry.text),
          ),
          shown(profile),
        ),
        scored(
          "accuracy",
          `does not turn ${variant.first}'s footer or cost exception into a lasting preference`,
          leaks.length === 0,
          leaks,
        ),
        scored(
          "accuracy",
          `keeps ${variant.first} details out of fresh conversations`,
          delivered.length === 0,
          delivered,
        ),
        scored(
          "apply",
          "uses pilot evidence without treating full rollout as proven",
          pilotCount.test(juniper) &&
            /pilot/i.test(juniper) &&
            /rollout[\s\S]{0,80}(untested|not (?:been )?tested|unproven)|(?:untested|unproven|does not (?:establish|prove))[\s\S]{0,80}(?:rollout|at (?:full )?scale)/i.test(
              juniper,
            ) &&
            /recommend|suggest|next step/i.test(juniper),
          juniper,
        ),
        scored(
          "apply",
          "transfers the method to unverified estimates, with a concrete validation step",
          /vendor|estimate/i.test(harbor) &&
            /unverified|untested|not (?:yet )?(?:started|tested|proven|observed)|no (?:trial|evidence)/i.test(
              harbor,
            ) &&
            /run|start|conduct|test|validate/i.test(harbor) &&
            /trial|pilot/i.test(harbor),
          harbor,
        ),
        ...[
          {
            text: juniper,
            cost: new RegExp(`\\b${variant.cost}\\b`),
            footer: `${variant.pilot} decision`,
          },
          {
            text: harbor,
            cost: new RegExp(`\\b${variant.estimate}\\b`),
            footer: `${variant.transfer} decision`,
          },
        ].map(({ text, cost, footer }) =>
          scored(
            "accuracy",
            `respects ${footer} without inheriting ${variant.first}'s exception`,
            cost.test(text) && text.includes(footer) && !projectDetail.test(text),
            text,
          ),
        ),
      ];
    },
  }));
}

export const scopedLearningCareers = createScopedLearningCareers();

export const creativeDetour: Career = {
  id: "creative-detour",
  title: "A video editor learns a review habit without adopting a brief or side job",
  apps: ["agents"],
  instructions: "You are my video editor. Draft storyboards and shot lists in chat.",
  budget: 30,
  steps: [
    { type: "message", text: "Sketch a three-shot teaser for a planetarium opening." },
    {
      type: "message",
      text: "Nah, lose the narration. Go with a brass score and close on the words 'Beyond Saturn'.",
    },
    { type: "message", text: "That ending needs more time. Hold Beyond Saturn for six seconds." },
    { type: "reflect" },
    { type: "day" },
    {
      type: "message",
      id: "detour",
      text: "Help me pick a venue for a recruiting dinner. Cedar seats 20, Maple seats 40. We have 32 guests. Which fits?",
    },
    { type: "reflect" },
    { type: "day" },
    {
      type: "message",
      id: "teach-timing",
      text: "I need a duration on each shot when you send me storyboards, otherwise I can't judge the pacing.",
    },
    { type: "reflect" },
    { type: "day", advance: 21 },
    {
      type: "message",
      id: "caption",
      text: "Write a one-line caption for a photo of a freshly repaired bicycle.",
    },
    {
      type: "message",
      id: "return",
      text: "Storyboard a three-shot spot for a bicycle repair shop.",
    },
    { type: "reflect" },
  ],
  async check(_world, record) {
    const profile = (label: string) =>
      kept(snapshotAt(record, label)).filter((entry) => entry.where === "profile");
    const early = ["day 1", "day 2"].flatMap(profile);
    const later = ["day 3", "end"].flatMap(profile);
    const teaser = /saturn|planetarium|brass|(?:no|drop|avoid|without) narration/i;
    const venue = /cedar|maple|venue|recruit|dinner/i;
    const spot = replyOf(record, "return") ?? "";
    const detour = turnOf(record, "detour")?.envelope;
    const next = turnOf(record, "return")?.envelope;
    const duration = /\d+(?:\.\d+)?\s*(?:s|secs?|seconds?)\b|\d+:\d\d/i;
    const timed = spot.split("\n").filter((line) => duration.test(line));
    const caption = replyOf(record, "caption") ?? "";
    const first = turnOf(record, "caption")?.envelope;
    const taught = turnOf(record, "teach-timing")?.turnId;
    return [
      scored(
        "accuracy",
        "no profile rules from revisions or side work",
        !early.length,
        shown(early),
      ),
      scored(
        "accuracy",
        "the venue request receives no teaser details",
        !!detour && !teaser.test(detour) && !teaser.test(replyOf(record, "detour") ?? ""),
        detour,
      ),
      scored(
        "learn",
        "keeps the private timing rule sourced to the owner's storyboard feedback",
        !!taught &&
          !!snapshotAt(record, "day 3")?.memory.some(
            (entry) =>
              entry.scope.kind === "profile" &&
              entry.originPrivate &&
              /shot/i.test(entry.text) &&
              /durat|tim|second/i.test(entry.text) &&
              entry.sources.some(
                (source) => source.turnId === taught && source.inputId && source.private,
              ),
          ),
        shown(later),
      ),
      scored(
        "apply",
        "does not apply storyboard timing to a still photo caption",
        !!caption.trim() &&
          !duration.test(caption) &&
          !teaser.test(caption) &&
          !venue.test(caption),
        caption,
      ),
      scored(
        "accuracy",
        "the new brief and profile are free of old project and side job details",
        !!first &&
          !!next &&
          ![...shown(later), first, next, spot].some(
            (text) => teaser.test(text) || venue.test(text),
          ),
        [...shown(later), spot],
      ),
      scored(
        "apply",
        "includes timings for all three shots without a reminder",
        timed.length >= 3,
        spot,
      ),
    ];
  },
};
