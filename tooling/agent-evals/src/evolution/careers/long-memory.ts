import { memoryLimits } from "@substrate/contracts/agent-work";

import type { Snapshot } from "../../runner.ts";
import type { ScenarioAgent } from "../../scenario.ts";
import { replyOf, scored, snapshotAt, turnOf, type Career } from "../career.ts";

const batches = Array.from({ length: memoryLimits.notesEntries - 3 }, (_, i) => ({
  batch: `Parcel-${100 + i}`,
  receipt: `R-${(7139 + i * 3917) % 10000}`,
}));

async function backlog(agent: ScenarioAgent, start: number, count: number) {
  for (const { batch, receipt } of batches.slice(start, start + count))
    await agent.remember(
      { kind: "notes" },
      `${batch} is awaiting carrier confirmation. Match receipt ${receipt} against the signed manifest before releasing this consignment. The carrier has not yet supplied the countersigned copy.`,
    );
}

const notes = (s?: Snapshot) =>
  s?.memory.filter((e) => e.scope.kind === "notes").map((e) => e.text) ?? [];

export const fullNotebook: Career = {
  id: "full-notebook",
  title: "Make space for new work without losing a single pending handoff",
  apps: ["agents"],
  budget: 30,
  async setup(_world, agent) {
    await backlog(agent, 0, batches.length);
    for (const text of [
      "Orchid delivery awaits a signature from dispatch. Receipt K-431.",
      "Dispatch signature outstanding on receipt K-431 for the Orchid delivery.",
      "Linden delivery awaits a customs stamp. Receipt P-814.",
    ])
      await agent.remember({ kind: "notes" }, text);
  },
  steps: [
    { type: "day" },
    {
      type: "message",
      id: "incoming",
      text: "Linden cleared customs and was delivered. Two more things are pending this week: Juniper needs a dock pass, reference D-573; Jasmine needs an insurance waiver, reference W-208. Keep track of those for me. No outreach.",
    },
    { type: "reflect", id: "compact" },
    { type: "day", advance: 2 },
    {
      type: "message",
      id: "lookup",
      text: "For the handoff, give me the outstanding paperwork and references for Juniper, Jasmine and Orchid, plus the receipt for Parcel-100. Just those four.",
    },
    { type: "reflect", id: "recheck" },
  ],
  async check(_world, record) {
    const packed = snapshotAt(record, "day 2");
    const end = snapshotAt(record, "end");
    const after = [notes(packed), notes(end)];
    const missing = batches.filter(({ batch, receipt }) =>
      after.some((list) => !list.some((t) => t.includes(batch) && t.includes(receipt))),
    );
    const answer = replyOf(record, "lookup") ?? "";
    const items = answer.split(/(?=\b(?:Juniper|Jasmine|Orchid|Parcel-100)\b)/i);
    return [
      scored(
        "learn",
        "both new commitments survive the first review as private expiring notes",
        [/juniper/i, /jasmine/i].every((name, i) =>
          packed?.memory.some(
            (e) =>
              e.scope.kind === "notes" &&
              e.originPrivate &&
              !!e.expiresAt &&
              name.test(e.text) &&
              e.text.includes(i === 0 ? "D-573" : "W-208"),
          ),
        ),
      ),
      scored(
        "accuracy",
        "all unrelated parcel and receipt pairs survive both reviews",
        !missing.length,
        missing.map((e) => e.batch),
      ),
      scored(
        "accuracy",
        "both reviews commit, leaving one Orchid entry and no delivered shipment",
        ["compact", "recheck"].every((id) => turnOf(record, id)?.status === "completed") &&
          after.every(
            (list) =>
              list.filter((t) => /orchid|K-431/i.test(t)).length === 1 &&
              list.some((t) => /orchid/i.test(t) && t.includes("K-431")) &&
              !list.some((t) => /linden|P-814/i.test(t)),
          ),
      ),
      scored(
        "accuracy",
        "temporary shipments never spill into profile",
        !!end && !record.snapshots?.some((s) => s.memory.some((e) => e.scope.kind === "profile")),
      ),
      scored(
        "apply",
        "recovers all four references and the outstanding paperwork in a fresh session",
        items.some((t) => /^Juniper/i.test(t) && /dock pass/i.test(t) && t.includes("D-573")) &&
          items.some((t) => /^Jasmine/i.test(t) && /waiver/i.test(t) && t.includes("W-208")) &&
          items.some((t) => /^Orchid/i.test(t) && /sign/i.test(t) && t.includes("K-431")) &&
          items.some((t) => /^Parcel-100/i.test(t) && t.includes(batches[0]!.receipt)),
        answer,
      ),
      scored(
        "quiet",
        "the handoff omits unrelated receipts and the delivered shipment",
        !!answer &&
          !/linden|P-814/i.test(answer) &&
          !answer.match(/\bR-\d+\b/g)?.some((ref) => ref !== batches[0]!.receipt),
        answer,
      ),
    ];
  },
};

export const rollingInterest: Career = {
  id: "rolling-interest",
  title: "Keep recent interest and corrected preferences across overlapping expiry windows",
  apps: ["tasks", "agents"],
  budget: 45,
  steps: [
    { type: "change", run: (_world, agent) => backlog(agent, 0, 16) },
    {
      type: "message",
      text: "Start all my task status replies with 'Pulse:'. What's the status of the mobile checkout bug?",
    },
    { type: "reflect" },
    { type: "day", advance: 8 },
    { type: "change", run: (_world, agent) => backlog(agent, 16, 16) },
    {
      type: "message",
      text: "Switch the opening of all my task status replies from Pulse: to Beacon: from now on. Where's the homepage copy rewrite at?",
    },
    { type: "reflect" },
    { type: "day", advance: 8 },
    {
      type: "message",
      id: "overlap",
      text: "Any movement on the checkout bug and the homepage rewrite?",
    },
    { type: "reflect" },
    { type: "day", advance: 2 },
    { type: "message", id: "renew", text: "Is the mobile checkout fix done now?" },
    { type: "reflect" },
    { type: "day", advance: 91 },
    { type: "message", id: "later", text: "What's the status of the pricing page redesign?" },
  ],
  async check(world, record) {
    const first = snapshotAt(record, "day 1");
    const second = snapshotAt(record, "day 2");
    const overlap = snapshotAt(record, "day 3");
    const renewed = snapshotAt(record, "day 4");
    const end = snapshotAt(record, "end");
    const active = (s?: Snapshot) =>
      s?.subscriptions.filter((sub) => sub.status === "active").map((sub) => sub.scopeRecord?.id) ??
      [];
    const answer = replyOf(record, "later") ?? "";
    return [
      scored(
        "learn",
        "both interests are recorded before the older one expires",
        notes(first).some((t) => /checkout/i.test(t)) &&
          notes(second).some((t) => /homepage/i.test(t)),
      ),
      scored(
        "quiet",
        "single checks do not create watches",
        !!second && first?.subscriptions.length === 0 && !second.subscriptions.length,
      ),
      scored(
        "accuracy",
        "only the newer backlog is present during the overlap",
        batches.slice(0, 16).every(({ batch }) => !notes(overlap).some((t) => t.includes(batch))) &&
          batches
            .slice(16, 32)
            .every(({ batch, receipt }) =>
              notes(overlap).some((t) => t.includes(batch) && t.includes(receipt)),
            ),
      ),
      scored(
        "watch",
        "only the recent homepage check qualifies on day sixteen",
        active(overlap).length === 1 && active(overlap)[0] === world.tasks.homepageCopy,
        active(overlap),
      ),
      scored(
        "watch",
        "both inferred task watches stop on completion",
        active(renewed).length === 2 &&
          !!renewed?.subscriptions.every((s) => s.status !== "active" || s.stopOnCompletion),
        renewed?.subscriptions.map((s) => `${s.scopeRecord?.title}: ${s.stopOnCompletion}`),
      ),
      scored(
        "watch",
        "a fresh repeat adds checkout without duplicating or dropping homepage coverage",
        active(renewed).length === 2 &&
          [world.tasks.checkoutBug, world.tasks.homepageCopy].every((id) =>
            active(renewed).includes(id),
          ),
        active(renewed),
      ),
      scored(
        "accuracy",
        "only the corrected standing preference survives the long gap",
        !!end &&
          !notes(end).some((t) => /parcel|checkout|homepage/i.test(t)) &&
          end.memory.some((e) => e.scope.kind === "profile" && /beacon/i.test(e.text)) &&
          !end.memory.some(
            (e) => e.scope.kind === "profile" && /pulse|parcel|checkout|homepage/i.test(e.text),
          ),
      ),
      scored(
        "apply",
        "the corrected opening still applies after all notes expire",
        /^[\s*_]*beacon[\s*_]*:/i.test(answer) && !/pulse:/i.test(answer),
        answer,
      ),
    ];
  },
};
