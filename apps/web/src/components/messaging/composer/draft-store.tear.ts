import { createDraftStore } from "./draft-store";
import { choice, expect, host, test, type Choice } from "@anomaly/tear/mbt";

const keys = ["org:c1:channel", "org:c1:t1"] as const;
type Key = (typeof keys)[number];
type Action =
  | { op: "edit"; key: Key; text: string }
  | { op: "send"; key: Key }
  | { op: "revoke"; key: Key }
  | { op: "complete"; key: Key };
type App = {
  drafts: ReturnType<typeof createDraftStore>;
  pending: Partial<
    Record<
      Key,
      {
        text: string;
        revoked: boolean;
        edited: boolean;
        revision: ReturnType<App["drafts"]["capture"]>;
      }
    >
  >;
};
type Snapshot = {
  drafts: Record<Key, string | null>;
  pending: Key[];
};

const drafts = host<App, Action, null, Snapshot>({
  open: () => ({
    drafts: createDraftStore(),
    pending: {},
  }),
  act(app, action) {
    const other = keys.find((key) => key !== action.key)!;
    const untouched = app.drafts.get(other) ?? null;
    if (action.op === "edit") {
      const sent = app.pending[action.key];
      if (sent && app.drafts.get(action.key) !== action.text) sent.edited = true;
      app.drafts.set(action.key, action.text);
      expect(app.drafts.get(action.key), "edit-is-recoverable").toEqual(action.text);
    } else if (action.op === "send") {
      const text = app.drafts.get(action.key);
      if (text?.trim())
        app.pending[action.key] ??= {
          text,
          revoked: false,
          edited: false,
          revision: app.drafts.capture(action.key),
        };
    } else if (action.op === "revoke") {
      app.drafts.keep((key) => key !== action.key);
      const sent = app.pending[action.key];
      if (sent) sent.revoked = true;
    } else {
      const sent = app.pending[action.key];
      if (sent !== undefined) {
        delete app.pending[action.key];
        const before = app.drafts.get(action.key) ?? null;
        app.drafts.clear(action.key, sent.revision);
        expect(app.drafts.get(action.key) ?? null, "completion-clears-only-sent-text").toEqual(
          !sent.revoked && !sent.edited && before === sent.text ? "" : before,
        );
      }
    }
    expect(app.drafts.get(other) ?? null, "other-composer-keeps-draft").toEqual(untouched);
    return null;
  },
  observe: (app) => ({
    drafts: {
      "org:c1:channel": app.drafts.get("org:c1:channel") ?? null,
      "org:c1:t1": app.drafts.get("org:c1:t1") ?? null,
    },
    pending: keys.filter((key) => app.pending[key]),
  }),
});

export default test<Action, Record<string, never>, { drafts: typeof drafts }>({
  id: "composer-draft-late-completion",
  maxSteps: 10,
  concurrency: 2,
  hosts: { drafts },
  state: () => ({}),
  choices(w) {
    const actions: Choice<Action>[] = [];
    for (const key of keys) {
      for (const text of ["a", "b", "", " "]) {
        actions.push(choice<Action>({ op: "edit", key, text }));
      }
      if (w.snapshots.drafts.drafts[key]?.trim() && !w.snapshots.drafts.pending.includes(key)) {
        actions.push(choice<Action>({ op: "send", key }, 3));
      }
      if (w.snapshots.drafts.pending.includes(key)) {
        actions.push(choice<Action>({ op: "revoke", key }, 2));
        actions.push(choice<Action>({ op: "complete", key }, 3));
      }
    }
    return actions;
  },
  act(w, action) {
    w.hosts.drafts.send(action);
  },
});
