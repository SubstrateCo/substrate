import { placeInSidebarOrder, type SidebarOrdered } from "./order.ts";
import { assert, expect, g, generated, host, test } from "@anomaly/tear/mbt";

type Action =
  | { op: "start"; size: number; keyed: number }
  | { op: "move"; from: number; at: number };

const sidebar = host<{ rows: SidebarOrdered[] }, Action, string[], string[]>({
  open: () => ({ rows: [] }),
  act(app, action) {
    if (action.op === "start") {
      app.rows = Array.from({ length: action.size }, (_, index) => ({
        id: `conversation-${index}`,
        sidebarSortKey: index < action.keyed ? `V${index.toString(36).padStart(2, "0")}V` : null,
      }));
    } else {
      const before = structuredClone(app.rows);
      const id = app.rows[action.from]!.id;
      const rest = app.rows.filter((row) => row.id !== id);
      const keys = placeInSidebarOrder(app.rows, id, rest[action.at - 1]?.id ?? null);
      expect(app.rows, "move-does-not-mutate-input").toEqual(before);
      assert(keys !== undefined, "valid-destination-is-accepted");
      // A sentinel above base-62 digits keeps unkeyed rows last.
      const key = (row: SidebarOrdered) => row.sidebarSortKey ?? "~";
      app.rows = app.rows
        .map((row) => ({ ...row, sidebarSortKey: keys.get(row.id) ?? row.sidebarSortKey }))
        .sort((a, b) => {
          if (key(a) === key(b)) return 0;
          return key(a) < key(b) ? -1 : 1;
        });
    }
    return app.rows.map(({ id }) => id);
  },
  observe: (app) => app.rows.map(({ id }) => id),
});

export default test<Action, string[], { sidebar: typeof sidebar }>({
  id: "sidebar-order",
  hosts: { sidebar },
  maxSteps: 50,
  state: () => [],
  choices(w) {
    if (!w.state.length) {
      return [
        generated("start", g.object({ op: "start", size: g.int(1, 32), keyed: g.int(0, 32) })),
      ];
    }
    const index = g.int(0, w.state.length - 1);
    return [generated("move", g.object({ op: "move", from: index, at: index }))];
  },
  act(w, action) {
    if (action.op === "start") {
      w.state.push(...Array.from({ length: action.size }, (_, index) => `conversation-${index}`));
    } else {
      // The model knows only list positions, not fractional keys or the production comparator.
      const [id] = w.state.splice(action.from, 1);
      w.state.splice(action.at, 0, id!);
    }
    w.hosts.sidebar.send(action);
  },
  reply(w, _sent, order) {
    expect(order, "moves-preserve-every-conversation-in-requested-order").toEqual(w.state);
  },
});
