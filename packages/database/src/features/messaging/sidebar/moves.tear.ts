import { compareSidebarOrder } from "@substrate/contracts/messaging/sidebar";

import { freshDatabase } from "../../../testing/database/database";
import { createMessagingService } from "../service";
import { choice, expect, host, test } from "@anomaly/tear/mbt";

type Action = { op: "first" | "last" };

async function open() {
  const f = await freshDatabase();
  await f.verifyEmails();
  const alice = f.messaging("alice");
  const { id } = await alice.createSidebarSection({ name: "Focus" });
  async function add(name: string) {
    const channel = await alice.createConversation({ kind: "channel", name });
    await alice.moveToSidebarSection(channel.id, id);
    return channel.id;
  }
  const rows = { a: await add("A"), b: await add("B"), c: await add("C"), d: await add("D") };
  return { alice, id, ...rows, db: f.db, organizationId: f.orgA };
}

type App = Awaited<ReturnType<typeof open>>;
async function move({ id, a, b, c, d }: App, alice: App["alice"], { op }: Action) {
  if (op === "first") await alice.placeInSidebar(a, id, b);
  else await alice.placeInSidebar(c, id, d);
  return null;
}

const sidebar = host<App, Action, null, string[]>({
  open,
  act: (app, action) => move(app, app.alice, action),
  round(app, actions) {
    // Start both requests with a connection in hand, even on a cold pool.
    const ready = Promise.withResolvers<void>();
    let waiting = actions.length;
    return Promise.all(
      actions.map((action) =>
        app.db.transaction(async (tx) => {
          if (--waiting === 0) ready.resolve();
          await ready.promise;
          const alice = createMessagingService(tx, {
            userId: "alice",
            organizationId: app.organizationId,
          });
          return move(app, alice, action);
        }),
      ),
    );
  },
  async observe({ alice, id }) {
    return (await alice.listConversations())
      .filter((row) => row.sidebarSectionId === id)
      .sort(compareSidebarOrder)
      .map((row) => row.name!);
  },
});

// The two moves commute. Only remember which have succeeded.
type State = Record<Action["op"], boolean>;
export default test<Action, State, { sidebar: typeof sidebar }>({
  id: "sidebar-independent-moves",
  hosts: { sidebar },
  concurrency: 2,
  maxSteps: 6,
  state: () => ({ first: false, last: false }),
  choices: () => [choice<Action>({ op: "first" }), choice<Action>({ op: "last" })],
  act(w, action) {
    w.hosts.sidebar.send(action);
  },
  reply(w, sent) {
    w.state[sent.action.op] = true;
  },
  check({ state, snapshots }) {
    expect(snapshots.sidebar, "independent-moves-survive").toEqual([
      ...(state.first ? ["B", "A"] : ["A", "B"]),
      ...(state.last ? ["D", "C"] : ["C", "D"]),
    ]);
  },
});
