import { sessionKeys } from "@substrate/contracts/agent-work";

import { agentSessions, agentWorkItems, messagingMessages } from "../../../../schema";
import { agentWorkFixture } from "../../../../testing/agent-work/agent-work";
import { freshDatabase } from "../../../../testing/database/database";
import { choice, expect, host, test } from "@anomaly/tear/mbt";
import { eq } from "drizzle-orm";

// Repeating an action retries the same client request, including in concurrent rounds.
const requests = {
  direct: "00000000-0000-4000-8000-000000000001",
  mention: "00000000-0000-4000-8000-000000000002",
  quoted: "00000000-0000-4000-8000-000000000003",
  colleague: "00000000-0000-4000-8000-000000000004",
};
type Action = { op: keyof typeof requests };

async function open() {
  const f = await freshDatabase();
  const { alice, bob, agent, dm } = await agentWorkFixture(f);
  const channel = await alice.createConversation({
    kind: "channel",
    name: "Planning",
    emails: ["bob@example.com"],
  });
  await alice.addAgent(channel.id, agent.agentId);
  return { db: f.db, alice, bob, agent, dm, channel };
}

type Snapshot = { expected: string[]; routed: string[] };
const routing = host<Awaited<ReturnType<typeof open>>, Action, null, Snapshot>({
  open,
  async act({ alice, bob, agent, dm, channel }, { op }) {
    const sender = op === "colleague" ? bob : alice;
    const mention = `@[agent:${agent.actorId}] Draft the launch plan`;
    const body = op === "quoted" ? `> ${mention}\nQuoted history` : mention;
    if (op === "direct")
      await alice.sendMessage(dm.id, "Check milestones", undefined, requests[op]);
    else await sender.sendMessage(channel.id, body, undefined, requests[op]);
    return null;
  },
  async observe({ db, agent }) {
    const messages = await db
      .select({ id: messagingMessages.id, request: messagingMessages.requestId })
      .from(messagingMessages);
    const items = await db
      .select({
        agentId: agentWorkItems.userAgentId,
        ref: agentWorkItems.sourceRef,
        key: agentSessions.key,
      })
      .from(agentWorkItems)
      .innerJoin(agentSessions, eq(agentSessions.id, agentWorkItems.sessionId));
    const expected = messages.flatMap(({ request }) =>
      request === requests.direct || request === requests.mention ? [request] : [],
    );
    const routed = items.map(({ agentId, ref, key }) => {
      if (agentId !== agent.agentId || ref.source !== "owner_message") return "unexpected-work";
      const origin = messages.find((message) => message.id === ref.messageId);
      if (
        ref.reason === "direct_message" &&
        key === sessionKeys.dm(ref.messageId) &&
        origin?.request === requests.direct
      )
        return requests.direct;
      if (
        ref.reason === "mention" &&
        key === sessionKeys.thread(ref.messageId) &&
        origin?.request === requests.mention
      )
        return requests.mention;
      return "misrouted";
    });
    return { expected: [...new Set(expected)].sort(), routed: routed.sort() };
  },
});

export default test<Action, undefined, { routing: typeof routing }>({
  id: "agent-message-routing",
  hosts: { routing },
  concurrency: 2,
  maxSteps: 8,
  choices: () => [
    choice<Action>({ op: "direct" }),
    choice<Action>({ op: "mention" }),
    choice<Action>({ op: "quoted" }),
    choice<Action>({ op: "colleague" }),
  ],
  act(w, action) {
    w.hosts.routing.send(action);
  },
  check({ snapshots: { routing } }) {
    expect(routing.routed, "only-owner-requests-route-once-to-their-session").toEqual(
      routing.expected,
    );
  },
});
