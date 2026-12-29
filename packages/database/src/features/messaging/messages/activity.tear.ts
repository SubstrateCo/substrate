import { freshDatabase } from "../../../testing/database/database";
import { assert, choice, host, test } from "@anomaly/tear/mbt";

async function open() {
  const f = await freshDatabase();
  await f.verifyEmails();
  const alice = f.messaging("alice");
  const bob = f.messaging("bob");
  const dm = await alice.createConversation({ kind: "dm", emails: ["bob@example.com"] });
  const root = await alice.sendMessage(dm.id, "topic");
  return { alice, bob, dm, root, requestId: crypto.randomUUID() };
}

type Action = { op: "toggle" | "send" | "reopen" };
type Snapshot = { replies: number; reacted: boolean };

const chat = host<Awaited<ReturnType<typeof open>>, Action, null, Snapshot>({
  open,
  async act({ alice, bob, dm, root, requestId }, { op }) {
    if (op === "toggle") await alice.toggleReaction(root.id, "👍");
    if (op === "send") await bob.sendMessage(dm.id, "answer", root.id, requestId);
    if (op === "reopen") {
      const reopened = await bob.createConversation({ kind: "dm", emails: ["alice@example.com"] });
      assert(reopened.id === dm.id, "same-dm");
    }
    return null;
  },
  async observe({ alice, dm }) {
    const [root] = await alice.listMessages(dm.id);
    return { replies: root!.replyCount, reacted: root!.reactions[0]?.reacted ?? false };
  },
});

export default test<Action, Snapshot, { chat: typeof chat }>({
  id: "dm-retries-and-toggles",
  hosts: { chat },
  concurrency: 4,
  maxSteps: 10,
  state: () => ({ replies: 0, reacted: false }),
  choices: () => [
    choice<Action>({ op: "toggle" }),
    choice<Action>({ op: "send" }),
    choice<Action>({ op: "reopen" }),
  ],
  act(w, action) {
    w.hosts.chat.send(action);
  },
  reply({ state }, { action }) {
    if (action.op === "toggle") state.reacted = !state.reacted;
    if (action.op === "send") state.replies = 1;
  },
  check({ state, snapshots }) {
    assert(snapshots.chat.replies === state.replies, "one-reply-per-request");
    assert(snapshots.chat.reacted === state.reacted, "every-toggle-counts");
  },
});
