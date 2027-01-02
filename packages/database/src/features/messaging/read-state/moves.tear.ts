import { RepositoryContext } from "../../../core/repository-context";
import { freshDatabase } from "../../../testing/database/database";
import { moveMessages } from "../messages/editing/message-moves";
import { messagingMessages } from "../schema";
import { choice, expect, host, test } from "@anomaly/tear/mbt";
import { asc } from "drizzle-orm";

// Message indices are send order. A read covers only the messages in that
// timeline or thread at that instant. Moves never change the per-message bit.
type Place = { room: number; thread: number | null };
type Message = Place & { mention: boolean; read: boolean };
type Action =
  | ({ op: "send"; mention: boolean } & Place)
  | { op: "read"; id: number; room: number }
  | ({ op: "move"; id: number } & Place)
  | { op: "new"; first: number; second: number; room: number };

const rooms = ["dm", "launch", "support"];
function initial(): Message[] {
  const places: [number, number | null][] = [
    [0, null],
    [1, null],
    [0, 0],
    [2, null],
    [1, 1],
    [0, null],
    [1, 1],
    [2, 3],
    [1, null],
  ];
  return places.map(([room, thread], id) => ({
    room,
    thread,
    mention: id === 1 || id === 7,
    read: false,
  }));
}

async function open() {
  const f = await freshDatabase();
  const alice = f.messaging("alice");
  const bob = f.messaging("bob");
  const dm = await alice.createConversation({ kind: "dm", emails: ["bob@example.com"] });
  const conversations = [dm.id];
  for (const name of rooms.slice(1)) {
    const channel = await alice.createConversation({ kind: "channel", name });
    await bob.joinConversation(channel.id);
    conversations.push(channel.id);
  }
  const ids: string[] = [];
  async function send({ room, thread, mention }: Place & { mention: boolean }) {
    const body = `${mention ? `@[person:${f.bob}] ` : ""}message ${ids.length}`;
    const row = await alice.sendMessage(
      conversations[room]!,
      body,
      thread === null ? undefined : ids[thread],
    );
    ids.push(row.id);
  }
  for (const message of initial()) await send(message);
  return { f, alice, bob, conversations, ids, send };
}

type Snapshot = {
  places: (Place & { id: number })[];
  unread: number[];
  counts: {
    room: number;
    total: number;
    mentions: number;
    badges: number;
    first: number | null;
    replies: number[];
  }[];
};

const chat = host<Awaited<ReturnType<typeof open>>, Action, null, Snapshot>({
  open,
  async act({ f, alice, bob, conversations, ids, send }, action) {
    if (action.op === "send") await send(action);
    if (action.op === "read") await bob.markRead(conversations[action.room]!, ids[action.id]!);
    if (action.op === "move")
      await alice.moveThread(
        ids[action.id]!,
        conversations[action.room]!,
        action.thread === null ? undefined : ids[action.thread],
      );
    if (action.op === "new")
      await f.db.transaction((tx) =>
        moveMessages(
          new RepositoryContext(tx, { organizationId: f.orgA, actorEntityId: f.alice }),
          { userId: "alice", organizationId: f.orgA },
          {
            to: "new_thread",
            conversationId: conversations[action.room]!,
            // The oldest selected message wins even when selected last.
            messageIds: [ids[action.second]!, ids[action.first]!],
          },
        ),
      );
    return null;
  },
  async observe({ f, bob, conversations, ids }) {
    const [messages, unread, counts] = await Promise.all([
      f.db
        .select({
          id: messagingMessages.id,
          conversationId: messagingMessages.conversationId,
          threadId: messagingMessages.threadId,
        })
        .from(messagingMessages)
        .orderBy(asc(messagingMessages.createdAt), asc(messagingMessages.id)),
      bob.unreadMessageIds(),
      bob.unreadCounts(),
    ]);
    return {
      places: messages.map((row) => ({
        id: ids.indexOf(row.id),
        room: conversations.indexOf(row.conversationId),
        thread: row.threadId === null ? null : ids.indexOf(row.threadId),
      })),
      unread: unread.map((id) => ids.indexOf(id)).sort((a, b) => a - b),
      counts: counts
        .map((row) => ({
          room: conversations.indexOf(row.conversationId),
          total: row.unreadCount,
          mentions: row.mentionCount,
          badges: row.badgeCount,
          first: row.firstUnreadMessageId === null ? null : ids.indexOf(row.firstUnreadMessageId),
          replies: row.unreadReplyThreadIds.map((id) => ids.indexOf(id)),
        }))
        .sort((a, b) => a.room - b.room),
    };
  },
});

function same(a: Place, b: Place) {
  return a.room === b.room && a.thread === b.thread;
}

export default test<Action, Message[], { chat: typeof chat }>({
  id: "moves-preserve-message-read-state",
  hosts: { chat },
  maxSteps: 16,
  state: initial,
  choices({ state }) {
    const places: Place[] = rooms.map((_, room) => ({ room, thread: null }));
    state.forEach(({ room, thread }, id) => {
      if (thread === null) places.push({ room, thread: id });
    });
    const actions = places.flatMap((place) =>
      [false, true].map((mention) => choice<Action>({ op: "send", ...place, mention })),
    );
    state.forEach((message, id) => {
      actions.push(choice<Action>({ op: "read", id, room: message.room }, message.read ? 2 : 7));
      for (const place of places)
        if (place.thread !== id && !same(message, place))
          actions.push(choice<Action>({ op: "move", id, ...place }));
      for (let second = id + 1; second < state.length; second++)
        if (same(message, state[second]!))
          rooms.forEach((_, room) =>
            actions.push(choice<Action>({ op: "new", first: id, second, room })),
          );
    });
    return actions;
  },
  act(w, action) {
    w.hosts.chat.send(action);
  },
  reply({ state }, { action }) {
    if (action.op === "send") {
      state.push({
        room: action.room,
        thread: action.thread,
        mention: action.mention,
        read: false,
      });
      return;
    }
    if (action.op === "read") {
      state.forEach((message, id) => {
        if (id <= action.id && same(message, state[action.id]!)) message.read = true;
      });
      return;
    }
    const selected = action.op === "new" ? [action.first, action.second] : [action.id];
    const target = action.op === "new" ? action.first : action.thread;
    state.forEach((message, id) => {
      if (selected.includes(id)) {
        message.room = action.room;
        message.thread = target === id ? null : target;
      } else if (message.thread !== null && selected.includes(message.thread)) {
        message.room = action.room;
        message.thread = target ?? message.thread;
      }
    });
  },
  check({ state, snapshots }) {
    expect(snapshots.chat.places, "thread-membership").toEqual(
      state.map(({ room, thread }, id) => ({ id, room, thread })),
    );
    // Bob implicitly follows DMs and any channel thread containing a mention.
    const followed = new Set(state.flatMap((m, id) => (m.mention ? [m.thread ?? id] : [])));
    const unread = state.flatMap((m, id) =>
      !m.read && (m.thread === null || m.room === 0 || followed.has(m.thread)) ? [id] : [],
    );
    expect(snapshots.chat.unread, "unread-identities").toEqual(unread);
    const counts: Snapshot["counts"] = [];
    rooms.forEach((_, room) => {
      const pending = unread.filter((id) => state[id]!.room === room);
      if (!pending.length) return;
      counts.push({
        room,
        total: pending.length,
        mentions: pending.filter((id) => state[id]!.mention).length,
        badges: pending.filter(
          (id) => room === 0 || state[id]!.thread !== null || state[id]!.mention,
        ).length,
        first: pending.find((id) => state[id]!.thread === null) ?? null,
        replies: pending.flatMap((id) => state[id]!.thread ?? []),
      });
    });
    expect(snapshots.chat.counts, "unread-by-conversation").toEqual(counts);
  },
});
