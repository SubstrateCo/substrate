import { SessionUpdatesV2 } from "./events.ts";
import { assert, choice, host, test, type Choice } from "@anomaly/tear/mbt";

type Action = { op: "chunk" | "snapshot" | "shortened" };

const stream = host({
  open: () => ({ updates: new SessionUpdatesV2(), source: "", emitted: "" }),
  act(app, action: Action) {
    if (action.op === "chunk") app.source += "x";
    const update =
      action.op === "chunk"
        ? app.updates.reduce({
            sessionUpdate: "agent_message_chunk",
            messageId: "message",
            content: { type: "text", text: "x" },
          })
        : app.updates.reduce({
            sessionUpdate: "agent_message",
            messageId: "message",
            content: [
              {
                type: "text",
                text: action.op === "snapshot" ? app.source : app.source.slice(0, -1),
              },
            ],
          });
    if (update?.type === "text") app.emitted += update.text;
    return null;
  },
  observe: (app) => ({ source: app.source, emitted: app.emitted }),
});

export default test<Action, undefined, { stream: typeof stream }>({
  id: "acp-v2-append-only-message",
  maxSteps: 10,
  hosts: { stream },
  choices(): Choice<Action>[] {
    return [
      choice<Action>({ op: "chunk" }),
      choice<Action>({ op: "snapshot" }),
      choice<Action>({ op: "shortened" }),
    ];
  },
  act(w, action) {
    w.hosts.stream.send(action);
  },
  check(w) {
    const { source, emitted } = w.snapshots.stream;
    assert(emitted === source, "message-text-not-duplicated", JSON.stringify({ source, emitted }));
  },
});
