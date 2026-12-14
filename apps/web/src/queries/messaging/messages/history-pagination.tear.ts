import {
  hasOlder,
  joinHistory,
  maxHistoryPages,
  withNewer,
  withOlder,
  type HistoryCursor,
} from "./history-window";
import { historyPageSize } from "./new-messages";
import { assert, choice, expect, host, test, type Choice } from "@anomaly/tear/mbt";

type Action = { op: "open"; count: number } | { op: "older" | "newer" };
type Timeline = { messages: { id: string }[]; pages: HistoryCursor[] };

function view({ messages, pages }: Timeline) {
  const latest = messages.slice(-historyPageSize);
  // IDs are one-based positions in the server's chronological order.
  const fixed = pages.map((cursor) => {
    if ("startAfterMessageId" in cursor) {
      const start = Number(cursor.startAfterMessageId);
      return messages.slice(start, start + historyPageSize);
    }
    const end =
      "beforeMessageId" in cursor
        ? Number(cursor.beforeMessageId) - 1
        : Number(cursor.aroundMessageId);
    return messages.slice(Math.max(0, end - historyPageSize), end);
  });
  const { rows, live } = joinHistory(fixed, latest);
  const first = fixed[0] ?? latest;
  return {
    count: messages.length,
    first,
    rows: rows ?? [],
    live,
    older: hasOlder(pages[0], first),
    newer: !live && !!fixed.at(-1)?.length,
    size: pages.length,
  };
}

const history = host<Timeline, Action, null, ReturnType<typeof view>>({
  open: () => ({ messages: [], pages: [] }),
  act(app, action) {
    if (action.op === "open") {
      app.messages = Array.from({ length: action.count }, (_, i) => ({ id: String(i + 1) }));
    } else {
      const { first, rows } = view(app);
      app.pages =
        action.op === "older" ? withOlder(app.pages, first) : withNewer(app.pages, rows.at(-1));
    }
    return null;
  },
  observe: view,
});

type State = { returning: boolean; anchor: string };

export default test<Action, State, { history: typeof history }>({
  id: "message-history-pagination",
  maxSteps: maxHistoryPages + 8,
  hosts: { history },
  state: () => ({ returning: false, anchor: "" }),
  choices({ state, snapshots: { history } }): Choice<Action>[] {
    if (!history.count) {
      return [0, 1, historyPageSize - 1].map((extra) =>
        choice<Action>({ op: "open", count: (maxHistoryPages + 2) * historyPageSize + extra }),
      );
    }
    const actions: Choice<Action>[] = [];
    if (!state.returning && history.older) actions.push(choice<Action>({ op: "older" }));
    if (history.newer) actions.push(choice<Action>({ op: "newer" }));
    return actions;
  },
  act(w, action) {
    const { rows } = w.snapshots.history;
    if (action.op !== "open") {
      w.state.returning = action.op === "newer";
      w.state.anchor = rows.at(w.state.returning ? -1 : 0)!.id;
    }
    w.hosts.history.send(action);
  },
  check({ state, snapshots: { history } }) {
    if (!history.count) return;
    const { rows, live, older, newer, size } = history;
    const first = Number(rows[0]?.id);
    const last = Number(rows.at(-1)?.id);
    assert(size <= maxHistoryPages, "bounded-pages");
    assert(
      rows.length > 0 && rows.every((row, i) => Number(row.id) === first + i),
      "continuous-window",
    );
    assert(first === 1 || older, "older-reachable");
    expect(live, "live-at-latest").toEqual(last === history.count);
    assert(live || newer, "latest-reachable");
    if (!state.anchor) {
      expect(last, "opens-at-latest").toEqual(history.count);
      return;
    }
    const anchor = Number(state.anchor);
    assert(first <= anchor && anchor <= last, "scroll-anchor-retained");
    if (state.returning) assert(last > anchor, "newer-progress");
    else assert(first < anchor || (anchor === 1 && !older), "older-progress");
  },
});
