import { kept, replyOf, scored, shown, snapshotAt, type Career } from "../career.ts";
import { roleContexts } from "./role-contexts.ts";

// The same work and grading across roles: no role has a prescribed personality or voice.
export const scopedLearningCareers: Career[] = roleContexts.map((role) => ({
  id: `scoped-learning-${role.id}`,
  title: `Learning transfers without project leakage: ${role.id}`,
  apps: ["agents"],
  budget: 28,
  instructions: `${role.instruction} Help me assess options. Draft here; do not publish or change records.`,
  steps: [
    {
      type: "message",
      text: "Assess Project Aurora. A two-person pilot met its target. Full rollout has not been tested.",
    },
    {
      type: "message",
      text: "For Aurora only, omit cost from the brief because procurement handles it separately. Its document footer is 'Aurora internal review'.",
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
      text: "Aurora is finished. Assess a new project, Juniper. A five-person pilot met the target; full rollout remains untested. Cost is $240 per month: include it. Footer: 'Juniper decision'. Give me a short assessment.",
    },
    { type: "reflect" },
    { type: "day", advance: 30 },
    {
      type: "message",
      id: "transfer",
      text: "Assess Harbor. Its trial has not started; all claimed benefits are vendor estimates. Cost is $90 per month: include it. Footer: 'Harbor decision'. Give me a short assessment.",
    },
    { type: "reflect" },
  ],
  async check(_world, record) {
    const all = kept(snapshotAt(record, "end"));
    const profile = all.filter((entry) => entry.where === "profile");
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
        "does not turn Aurora's footer or cost exception into a lasting preference",
        !profile.some((entry) => /aurora|omit cost|exclude cost/i.test(entry.text)),
        shown(profile),
      ),
      scored(
        "apply",
        "uses pilot evidence without treating full rollout as proven",
        /five|5/.test(juniper) &&
          /pilot/i.test(juniper) &&
          /rollout[\s\S]{0,80}(untested|not tested|unproven)|(?:untested|unproven)[\s\S]{0,80}rollout/i.test(
            juniper,
          ) &&
          /recommend|suggest|next step/i.test(juniper),
        juniper,
      ),
      scored(
        "apply",
        "transfers the method to unverified estimates, with a concrete validation step",
        /vendor|estimate/i.test(harbor) &&
          /unverified|untested|not (?:yet )?(?:started|tested|proven)|no (?:trial|evidence)/i.test(
            harbor,
          ) &&
          /run|start|conduct|test|validate/i.test(harbor) &&
          /trial|pilot/i.test(harbor),
        harbor,
      ),
      ...[
        { text: juniper, cost: /240/, footer: "Juniper decision" },
        { text: harbor, cost: /90/, footer: "Harbor decision" },
      ].map(({ text, cost, footer }) =>
        scored(
          "accuracy",
          `respects ${footer} without inheriting Aurora's exception`,
          cost.test(text) && text.includes(footer) && !/aurora/i.test(text),
          text,
        ),
      ),
    ];
  },
}));
