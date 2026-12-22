import { agentWorkItems, messagingMessages } from "../../../../schema";
import { agentWorkFixture } from "../../../../testing/agent-work/agent-work";
import { ownedAgent } from "../../../../testing/agent-work/agents";
import { freshDatabase } from "../../../../testing/database/database";
import { claimThreadReply } from "./decision";
import { assert, choice, expect, host, test } from "@anomaly/tear/mbt";
import { eq } from "drizzle-orm";

type Action = { op: "select" | "decline" | "remove" | "reclaim" };

async function open() {
  const f = await freshDatabase();
  const { alice, bob, agent } = await agentWorkFixture(f);
  const peer = await ownedAgent(f, "bob", "Security");
  const channel = await alice.createConversation({ kind: "channel", name: "Council" });
  await alice.addAgent(channel.id, agent.agentId);
  await bob.addAgent(channel.id, peer.agentId);
  const message = await alice.sendMessage(
    channel.id,
    `@[agent:${agent.actorId}] @[agent:${peer.actorId}] Review this`,
  );
  const [row] = await f.db
    .select({ due: messagingMessages.attentionDueAt })
    .from(messagingMessages)
    .where(eq(messagingMessages.id, message.id));
  const now = row?.due;
  if (!now) throw new Error("Missing Jev deadline");
  const claim = await claimThreadReply(f.db, now);
  if (!claim) throw new Error("Missing Jev decision");
  expect(claim.candidateIds, "only-peer-needs-jev").toEqual([peer.actorId]);
  return {
    db: f.db,
    bob,
    channel,
    peer,
    agent,
    message,
    claim,
    now,
  };
}

type App = Awaited<ReturnType<typeof open>> & { selected?: boolean };
type Snapshot = { selected: boolean | null; routes: string[] };
const jev = host<App, Action, null, Snapshot>({
  open,
  async act(app, { op }) {
    const { db, bob, channel, peer, claim, now } = app;
    if (op === "remove") await bob.removeAgent(channel.id, peer.actorId);
    if (op === "reclaim") {
      const expiry = new Date(now.getTime() + 30_000);
      const next = await claimThreadReply(db, expiry);
      if (!next) throw new Error("Expired claim was not recoverable");
      expect(next.messageId, "same-message-reclaimed").toEqual(app.message.id);
      const late = await claim.complete(0, now);
      assert(late.result === "stale", "reclaimed-decision-rejects-old-worker");
      app.claim = next;
      app.now = expiry;
      return null;
    }
    const complete = () => claim.complete(op === "decline" ? "none" : 0, now);
    const results = await Promise.all([complete(), complete()]);
    app.selected = op === "select";
    expect(results.map((r) => r.result).sort(), "one-decision-wins").toEqual([
      app.selected ? "admitted" : "quiet",
      "stale",
    ]);
    return null;
  },
  async observe({ db, agent, peer, message, selected }) {
    const items = await db.select().from(agentWorkItems);
    const routes = items.map(({ userAgentId, sourceRef: ref }) => {
      if (
        userAgentId === agent.agentId &&
        ref.source === "owner_message" &&
        ref.messageId === message.id
      )
        return "direct";
      if (userAgentId === peer.agentId && ref.source === "subscription_event") {
        expect(ref.messageIds, "jev-keeps-source-message").toEqual([message.id]);
        return "jev";
      }
      return "unexpected";
    });
    return { selected: selected ?? null, routes: routes.sort() };
  },
});

export default test<Action, undefined, { jev: typeof jev }>({
  id: "jev-mixed-mention",
  hosts: { jev },
  maxSteps: 5,
  choices: ({ snapshots: { jev } }) =>
    jev.selected !== null
      ? []
      : [
          choice<Action>({ op: "select" }),
          choice<Action>({ op: "decline" }),
          choice<Action>({ op: "remove" }),
          choice<Action>({ op: "reclaim" }),
        ],
  act(w, action) {
    w.hosts.jev.send(action);
  },
  check({ snapshots: { jev } }) {
    expect(jev.routes, "direct-once-and-jev-only-if-selected").toEqual(
      jev.selected ? ["direct", "jev"] : ["direct"],
    );
  },
});
