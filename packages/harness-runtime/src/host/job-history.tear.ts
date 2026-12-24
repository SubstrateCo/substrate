import { createJobHistory } from "./job-history.ts";
import { choice, expect, host, test } from "@anomaly/tear/mbt";

type Action = { op: "start" | "finish"; id: string } | { op: "clear" };
const ids = ["first", "replacement", "update"];

const history = host({
  open: createJobHistory,
  act(jobs, action: Action) {
    if (action.op === "clear") jobs.clear();
    else {
      const { id, op } = action;
      const output = op === "start" ? "" : id;
      jobs.change({
        harness: "claude",
        status: op === "start" ? "running" : "succeeded",
        output,
        cursor: output.length,
        ...(id === "update"
          ? ({ jobId: id, action: "update", hasMore: false, outputTruncated: false } as const)
          : ({ loginId: id, type: "agent" } as const)),
      });
    }
    return null;
  },
  observe(jobs) {
    return {
      busy: jobs.busy(),
      readable: ids.filter(
        (id) =>
          jobs.read(id === "update" ? { jobId: id, cursor: 0 } : { loginId: id, cursor: 0 })
            ?.output === id,
      ),
    };
  },
});

type Model = { started: string[]; finished: string[] };

export default test<Action, Model, { history: typeof history }>({
  id: "harness-job-retirement",
  hosts: { history },
  maxSteps: 12,
  state: () => ({ started: [], finished: [] }),
  choices({ state }) {
    const actions = ids.flatMap((id) =>
      state.finished.includes(id)
        ? []
        : [choice<Action>({ op: state.started.includes(id) ? "finish" : "start", id })],
    );
    if (state.started.length) actions.push(choice<Action>({ op: "clear" }));
    return actions;
  },
  act(w, action) {
    if (action.op === "clear") {
      w.state.started = [];
      w.state.finished = [];
    } else if (action.op === "start") w.state.started.push(action.id);
    else w.state.finished.push(action.id);
    w.hosts.history.send(action);
  },
  check({ state, snapshots }) {
    const latestLogin = state.started.filter((id) => id !== "update").at(-1);
    expect(snapshots.history.busy, "retain-until-all-jobs-finish").toEqual(
      state.started.length !== state.finished.length,
    );
    expect(snapshots.history.readable, "only-latest-terminal-results-survive").toEqual(
      ids.filter((id) => (id === latestLogin || id === "update") && state.finished.includes(id)),
    );
  },
});
