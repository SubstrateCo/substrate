import { QueryClient, QueryObserver } from "@tanstack/react-query";

import { messagesQueryOptions } from "../options";
import { appendNewMessages, historyPageSize } from "./new-messages";
import type { Message } from "@/api/messaging/requests";
import { assert, choice, host, test } from "@anomaly/tear/mbt";

const location = { organizationId: "org", conversationId: "chat" };
type Action = { op: "start" | "deliver" | "refresh" | "burst" };

function message(n: number): Message {
  return {
    id: String(n),
    conversationId: "chat",
    threadId: null,
    deletedAt: null,
    replyCount: 0,
    hasLiveReplies: false,
    body: `Message ${n}`,
    authorName: "Alice",
    authorImage: null,
    authorAvatar: null,
    authorProvider: null,
    authorType: "human",
    authorExternal: false,
    authorActorEntityId: "alice",
    createdAt: new Date(n * 1000).toISOString(),
    editedAt: null,
    settledAt: null,
    settledByName: null,
    attachments: [],
    reactions: [],
    canModify: false,
    originTurnId: null,
  };
}

function open() {
  const client = new QueryClient();
  let newest = historyPageSize;
  const page = () =>
    Array.from({ length: historyPageSize }, (_, i) => message(newest - historyPageSize + 1 + i));
  const observer = new QueryObserver(client, {
    ...messagesQueryOptions("org", "chat"),
    staleTime: Infinity,
    initialData: page(),
    queryFn: async () => page(),
  });
  const stop = observer.subscribe(() => {});
  let deliver: (() => Promise<boolean>) | undefined;
  let visibleNewest = newest;
  let handled = true;
  return {
    async act({ op }: Action) {
      if (op === "start") {
        const row = message(++newest);
        const response = Promise.withResolvers<Message[]>();
        const done = appendNewMessages(client, location, {
          messageId: row.id,
          load: async () => response.promise,
        });
        deliver = () => {
          response.resolve([row]);
          return done;
        };
      } else if (op === "deliver") {
        handled = await deliver!();
        visibleNewest = newest;
        deliver = undefined;
      } else {
        newest += op === "burst" ? historyPageSize : 1;
        await observer.refetch();
        visibleNewest = newest;
      }
      return null;
    },
    observe: () => ({
      pending: !!deliver,
      visibleNewest,
      handled,
      ids: observer.getCurrentResult().data!.map((row) => Number(row.id)),
    }),
    async close() {
      await deliver?.();
      stop();
      client.clear();
    },
  };
}

type App = ReturnType<typeof open>;
const timeline = host({
  open,
  act: (app: App, action: Action) => app.act(action),
  observe: (app: App) => app.observe(),
  close: (app: App) => app.close(),
});

// One incremental response stays in flight across any number of full refreshes.
export default test<Action, null, { timeline: typeof timeline }>({
  id: "late-history-append",
  hosts: { timeline },
  maxSteps: 10,
  state: () => null,
  choices: (w) => [
    choice<Action>({ op: w.snapshots.timeline.pending ? "deliver" : "start" }, 2),
    choice<Action>({ op: "refresh" }),
    choice<Action>({ op: "burst" }),
  ],
  act(w, action) {
    w.hosts.timeline.send(action);
  },
  check(w) {
    const { ids, visibleNewest, handled } = w.snapshots.timeline;
    assert(handled, "no-redundant-full-read", "Delivery requested a fallback refresh");
    assert(ids.length === historyPageSize, "bounded-page", `Got ${ids.length} messages`);
    for (let i = 0; i < historyPageSize; i++) {
      const expected = visibleNewest - historyPageSize + 1 + i;
      assert(
        ids[i] === expected,
        "timeline-shows-latest-page",
        `Expected message ${expected} at ${i}, got ${ids[i]}`,
      );
    }
  },
});
