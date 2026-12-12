import { createMemoryHistory } from "@tanstack/react-router";

import { panelBackHref, panelReturnDelta, trackPanelHistory } from "./panel-history";
import { choice, expect, host, test } from "@anomaly/tear/mbt";

const list = "/contacts?workspaceId=team";
type Action = { op: "open" | "back" | "forward" | "dismiss" };

function open() {
  const history = createMemoryHistory({ initialEntries: [list] });
  trackPanelHistory(history);
  return history;
}

const panels = host<ReturnType<typeof open>, Action, boolean, string>({
  open,
  async act(history, { op }) {
    let target: string | undefined;
    if (op === "open") {
      history.push(
        `${list}&recordId=${history.location.href.endsWith("first") ? "second" : "first"}`,
      );
    } else if (op === "back") {
      target = panelBackHref(history);
      history.back();
    } else if (op === "forward") {
      history.forward();
    } else {
      const delta = panelReturnDelta(history, list, ["recordId"]);
      if (delta === undefined) return false;
      target = list;
      history.go(delta);
    }
    await Promise.resolve();
    return !target || history.location.href === target;
  },
  observe: (history) => history.location.href,
});

export default test<Action, undefined, { panels: typeof panels }>({
  id: "panel-history",
  hosts: { panels },
  maxSteps: 10,
  choices: (w) => [
    choice<Action>({ op: "open" }, 3),
    choice<Action>({ op: "back" }),
    choice<Action>({ op: "forward" }),
    ...(w.snapshots.panels === list ? [] : [choice<Action>({ op: "dismiss" })]),
  ],
  act(w, action) {
    w.hosts.panels.send(action);
  },
  reply(_w, _sent, result) {
    expect(result, "panel-target-reached").toEqual(true);
  },
});
