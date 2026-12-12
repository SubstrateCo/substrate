import { joinHistory, seedHistoryPage, withOlder } from "./history-window";
import { historyPageSize } from "./new-messages";
import type { Message } from "@/api/messaging/requests";
import { choice, expect, host, test, type Choice } from "@anomaly/tear/mbt";

type Row = Pick<Message, "id" | "body" | "editedAt" | "deletedAt">;
type Window = { fixed: Row[][]; latest: Row[]; server: Row[]; revision: number };
type Action = { op: "older" | "incoming" | "edit" | "delete"; fixedFirst?: boolean };
type Snapshot = { visible: Row[]; seeded: Row[]; server: Row[]; fixed: boolean };

const original = (id: number): Row => ({
  id: String(id),
  body: "original",
  editedAt: null,
  deletedAt: null,
});

const timeline = host<Window, Action, null, Snapshot>({
  open: () => {
    const server = Array.from({ length: historyPageSize }, (_, i) => original(i + 1));
    return { fixed: [], latest: server, server, revision: 0 };
  },
  act(app, { op, fixedFirst }) {
    const last = app.server.at(-1)!;
    if (op === "older") {
      app.fixed = withOlder([], app.latest).map((cursor) =>
        "beforeMessageId" in cursor ? [original(0)] : app.latest,
      );
    } else if (op === "incoming") {
      app.server = [...app.server.slice(1), original(Number(last.id) + 1)];
      app.latest = app.server;
    } else {
      const time = new Date(++app.revision * 1000).toISOString();
      const changed =
        op === "edit"
          ? { ...last, body: `edit ${app.revision}`, editedAt: time }
          : { ...last, body: "", deletedAt: time };
      app.server = [...app.server.slice(0, -1), changed];
      if (fixedFirst) app.fixed[1] = app.server;
      else app.latest = app.server;
    }
    return null;
  },
  observe: ({ fixed, latest, server }) => ({
    visible: joinHistory(fixed, latest).rows ?? [],
    seeded: seedHistoryPage(latest, fixed.at(-1)),
    server,
    fixed: fixed.length > 0,
  }),
});

export default test<Action, null, { timeline: typeof timeline }>({
  id: "message-history-overlap",
  maxSteps: 10,
  hosts: { timeline },
  state: () => null,
  choices({ snapshots: { timeline } }) {
    const actions: Choice<Action>[] = [choice<Action>({ op: "incoming" })];
    const last = timeline.server.at(-1)!;
    const atAnchor = last.id === String(historyPageSize);
    if (!timeline.fixed && atAnchor) actions.push(choice<Action>({ op: "older" }));
    if (!last.deletedAt) {
      actions.push(choice<Action>({ op: "edit" }), choice<Action>({ op: "delete" }));
      if (timeline.fixed && atAnchor)
        actions.push(
          choice<Action>({ op: "edit", fixedFirst: true }),
          choice<Action>({ op: "delete", fixedFirst: true }),
        );
    }
    return actions;
  },
  act(w, action) {
    w.hosts.timeline.send(action);
  },
  check({ snapshots: { timeline } }) {
    const { visible, server, fixed } = timeline;
    const ids = visible.map((row) => row.id);
    const end = Number(server.at(-1)!.id);
    const start = fixed ? 0 : end - historyPageSize + 1;
    expect(ids, "continuous-window").toEqual(
      Array.from({ length: end - start + 1 }, (_, i) => String(start + i)),
    );
    expect(timeline.seeded, "seed-preserves-revisions").toEqual(server);
    for (const row of server) {
      const shown = visible.find((item) => item.id === row.id);
      expect(shown, row.deletedAt ? "deleted-body-hidden" : "latest-edit-visible").toEqual(row);
    }
  },
});
