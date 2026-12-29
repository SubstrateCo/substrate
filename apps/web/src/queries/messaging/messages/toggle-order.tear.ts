import { MutationObserver, QueryClient } from "@tanstack/react-query";

import { queryKeys } from "../../keys";
import { reactionMutationOptions } from "./reactions";
import { assert, choice, host, test } from "@anomaly/tear/mbt";

type Action = { op: "toggle"; delay: number };
const key = queryKeys.messages("org", "conversation");

function open() {
  const client = new QueryClient();
  const tick = Promise.resolve();
  let active = false;
  client.setQueryData(key, [{ id: "message", reactions: [] }]);
  return {
    async toggle({ delay }: Action) {
      const mutation = new MutationObserver(client, {
        ...reactionMutationOptions(client, "org", "conversation", "message"),
        mutationFn: async (_emoji: string) => {
          active = !active;
          const reply = {
            active,
            reactions: active ? [{ emoji: "👍", count: 1, reacted: true }] : [],
          };
          for (let i = 0; i < delay; i++) await tick;
          return reply;
        },
      });
      await mutation.mutate("👍");
      return null;
    },
    observe() {
      const rows = client.getQueryData<{ reactions: unknown[] }[]>(key);
      return {
        active,
        shown: !!rows?.[0]?.reactions.length,
        invalidated: !!client.getQueryState(key)?.isInvalidated,
      };
    },
    close: () => client.clear(),
  };
}

type App = ReturnType<typeof open>;
const messages = host({
  open,
  act: (app: App, action: Action) => app.toggle(action),
  observe: (app: App) => app.observe(),
  close: (app: App) => app.close(),
});

export default test<Action, undefined, { messages: typeof messages }>({
  id: "reaction-toggle-response-order",
  hosts: { messages },
  concurrency: 2,
  maxSteps: 10,
  choices: () => [
    choice<Action>({ op: "toggle", delay: 0 }),
    choice<Action>({ op: "toggle", delay: 4 }),
  ],
  act(w, action) {
    w.hosts.messages.send(action);
  },
  check(w) {
    const { active, shown, invalidated } = w.snapshots.messages;
    assert(
      invalidated || active === shown,
      "settled-reactions-match-server",
      `Server reaction=${active}, cached reaction=${shown}, invalidated=${invalidated}`,
    );
  },
});
