import { freshDatabase } from "../../../testing/database/database";
import { createFeedService } from "../../notifications/service";
import { choice, expect, host, test } from "@anomaly/tear/mbt";

// Both people receive every incoming DM. In this model they read from the
// conversation or clear their whole Inbox, so the two unread sets must agree.
const users = ["alice", "bob"] as const;
type User = (typeof users)[number];
type Action =
  | { op: "clear"; user: User }
  | { op: "read"; user: User; id: number }
  | { op: "move"; user: User; id: number; thread: number | null };
const initial = (): (number | null)[] => [null, null, 0, 1, null, null, 1, 0];

async function open() {
  const f = await freshDatabase();
  const readers = users.map((userId) => ({
    userId,
    chat: f.messaging(userId),
    feed: createFeedService(f.db, { userId, organizationId: f.orgA }),
  }));
  const dm = await readers[0]!.chat.createConversation({ kind: "dm", emails: ["bob@example.com"] });
  const ids: string[] = [];
  for (const thread of initial()) {
    const { chat } = readers[ids.length % 2]!;
    const message = await chat.sendMessage(
      dm.id,
      `Message ${ids.length}`,
      thread === null ? undefined : ids[thread],
    );
    ids.push(message.id);
  }
  return { readers, ids, dm };
}

type Snapshot = { userId: User; unread: number[]; notices: number }[];
const dm = host<Awaited<ReturnType<typeof open>>, Action, null, Snapshot>({
  open,
  async act({ readers, ids, dm }, action) {
    const { chat, feed } = readers[users.indexOf(action.user)]!;
    if (action.op === "clear") await feed.markAllRead();
    if (action.op === "read") await chat.markRead(dm.id, ids[action.id]!);
    if (action.op === "move")
      await chat.moveThread(
        ids[action.id]!,
        dm.id,
        action.thread === null ? undefined : ids[action.thread],
      );
    return null;
  },
  observe({ readers, ids }) {
    return Promise.all(
      readers.map(async ({ userId, chat, feed }) => {
        const [messages, groups] = await Promise.all([
          chat.unreadMessageIds(),
          feed.groups({ filter: "unread", limit: 10 }),
        ]);
        return {
          userId,
          unread: messages.map((id) => ids.indexOf(id)).sort((a, b) => a - b),
          notices: groups.items.reduce((sum, group) => sum + group.unreadCount, 0),
        };
      }),
    );
  },
});

export default test<Action, { threads: (number | null)[]; read: boolean[] }, { dm: typeof dm }>({
  id: "two-way-dm-moves-and-inbox-reads",
  hosts: { dm },
  maxSteps: 16,
  state: () => ({ threads: initial(), read: initial().map(() => false) }),
  choices({ state }) {
    return users.flatMap((user) => {
      const actions = [choice<Action>({ op: "clear", user })];
      state.threads.forEach((thread, id) => {
        if (!state.read[id] && users[id % 2] !== user)
          actions.push(choice<Action>({ op: "read", user, id }, 2));
        // Keep the first two roots fixed so replies can move back and forth.
        if (id >= 2)
          for (const target of [null, 0, 1])
            if (target !== thread)
              actions.push(choice<Action>({ op: "move", user, id, thread: target }));
      });
      return actions;
    });
  },
  act(w, action) {
    w.hosts.dm.send(action);
  },
  reply({ state }, { action }) {
    if (action.op === "move") {
      state.threads[action.id] = action.thread;
      return;
    }
    state.threads.forEach((thread, id) => {
      if (users[id % 2] === action.user) return;
      if (action.op === "clear" || (id <= action.id && thread === state.threads[action.id]))
        state.read[id] = true;
    });
  },
  check({ state, snapshots }) {
    for (const { userId, unread, notices } of snapshots.dm) {
      const expected = state.read.flatMap((read, id) =>
        !read && users[id % 2] !== userId ? [id] : [],
      );
      expect(unread, `${userId}-messages`).toEqual(expected);
      expect(notices, `${userId}-inbox`).toEqual(expected.length);
    }
  },
});
