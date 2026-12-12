import { createDraftStore } from "./draft-store";
import { choice, expect, host, test } from "@anomaly/tear/mbt";

const key = "org:c1:channel";
const sent = "Thanks";
type Action = { op: "write"; text: string } | { op: "delivered" };

function open() {
  const drafts = createDraftStore();
  drafts.set(key, sent);
  drafts.keep(() => false);
  // Access returns while the previous send is still in flight.
  return { drafts, pending: true };
}

const composer = host<ReturnType<typeof open>, Action, boolean, boolean>({
  open,
  act(app, action) {
    if (action.op === "write") {
      app.drafts.set(key, action.text);
      return app.drafts.get(key) === action.text;
    }
    const before = app.drafts.get(key);
    app.drafts.clear(key, sent);
    app.pending = false;
    return app.drafts.get(key) === before;
  },
  observe: (app) => app.pending,
});

export default test<Action, undefined, { composer: typeof composer }>({
  id: "draft-after-access-returns",
  hosts: { composer },
  maxSteps: 10,
  choices: (w) => [
    choice<Action>({ op: "write", text: "New message" }),
    choice<Action>({ op: "write", text: sent }),
    ...(w.snapshots.composer ? [choice<Action>({ op: "delivered" })] : []),
  ],
  act(w, action) {
    w.hosts.composer.send(action);
  },
  reply(_w, sentAction, result) {
    expect(
      result,
      sentAction.action.op === "write" ? "draft-saved" : "old-send-preserves-new-draft",
    ).toEqual(true);
  },
});
