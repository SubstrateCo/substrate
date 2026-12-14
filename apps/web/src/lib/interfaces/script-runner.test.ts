import type { JsonValue } from "@substrate/contracts/harness-runtime";

import type { FromWorker, ScriptOutcome, ToWorker } from "./protocol";
import { createScriptRunner, type ScriptHost } from "./script-runner";
import { afterEach, expect, jest, test } from "bun:test";

afterEach(() => jest.useRealTimers());

function fixture(tool: ScriptHost["tool"] = async () => null) {
  jest.useFakeTimers();
  const workers: FakeWorker[] = [];
  class FakeWorker extends EventTarget implements Worker {
    onmessage: Worker["onmessage"] = null;
    onmessageerror: Worker["onmessageerror"] = null;
    onerror: Worker["onerror"] = null;
    messages: ToWorker[] = [];
    terminated = false;
    postMessage(message: ToWorker) {
      this.messages.push(message);
    }
    terminate() {
      this.terminated = true;
    }
    receive(message: FromWorker) {
      this.onmessage?.call(this, new MessageEvent<FromWorker>("message", { data: message }));
    }
    runId() {
      const message = this.messages.find((entry) => entry.type === "run");
      if (!message) throw new Error("No run was sent.");
      return message.runId;
    }
  }
  const runner = createScriptRunner(
    {
      tool,
      fetch: async () => {
        throw new Error("Unexpected fetch.");
      },
    },
    () => {
      const worker = new FakeWorker();
      workers.push(worker);
      return worker;
    },
  );
  return { runner, workers };
}

for (const pending of [false, true]) {
  test(`a hidden interface releases its worker ${pending ? "after the pending run" : "as soon as idle"} and restarts on demand`, async () => {
    const { runner, workers } = fixture();
    const run = runner.run("return 7", {});
    const first = workers[0]!;
    if (pending) runner.setHidden(true);
    expect(first.terminated).toBe(false);
    const outcome: ScriptOutcome = { ok: true, value: 7, logs: ["finished"] };
    first.receive({ type: "done", runId: first.runId(), outcome });
    expect(await run).toEqual(outcome);
    if (!pending) runner.setHidden(true);
    expect(first.terminated).toBe(true);
    runner.setHidden(false);
    expect(workers).toHaveLength(1);
    expect(runner.status().logs).toEqual(["finished"]);
    const next = runner.run("return 8", {});
    const replacement = workers[1]!;
    replacement.receive({
      type: "done",
      runId: replacement.runId(),
      outcome: { ok: true, value: 8, logs: [] },
    });
    expect(await next).toMatchObject({ value: 8 });
    runner.dispose();
  });
}

test("an elapsed-time timeout settles every run and a later run succeeds on a replacement", async () => {
  const { runner, workers } = fixture();
  const first = runner.run("stuck", {});
  jest.advanceTimersByTime(30_000);
  const second = runner.run("also pending", {});
  expect(runner.status().running).toBe(2);
  jest.advanceTimersByTime(29_999);
  expect(workers[0]!.terminated).toBe(false);
  jest.advanceTimersByTime(1);
  const outcomes = await Promise.all([first, second]);
  expect(outcomes).toEqual([
    { ok: false, message: "The script stopped responding and was ended.", logs: [] },
    { ok: false, message: "The script stopped responding and was ended.", logs: [] },
  ]);
  expect(workers[0]!.terminated).toBe(true);
  expect(runner.status().running).toBe(0);

  const next = runner.run("return 42", {});
  expect(workers).toHaveLength(2);
  const replacement = workers[1]!;
  replacement.receive({
    type: "done",
    runId: replacement.runId(),
    outcome: { ok: true, value: 42, logs: ["recovered"] },
  });
  expect(await next).toEqual({ ok: true, value: 42, logs: ["recovered"] });
  expect(runner.status()).toEqual({ running: 0, error: null, logs: ["recovered"] });
  runner.dispose();
});

for (const fails of [false, true]) {
  test(`host calls still time out and their late ${fails ? "failure" : "result"} cannot reach a replacement`, async () => {
    const response = Promise.withResolvers<JsonValue>();
    const { runner, workers } = fixture(() => response.promise);
    const pending = runner.run("await tool()", {});
    const original = workers[0]!;
    original.receive({
      type: "host",
      kind: "tool",
      runId: original.runId(),
      callId: 1,
      tool: "search",
      input: null,
    });
    jest.advanceTimersByTime(60_000);
    expect(await pending).toEqual({
      ok: false,
      message: "The script stopped responding and was ended.",
      logs: [],
    });
    expect(runner.status().running).toBe(0);
    const next = runner.run("return 42", {});
    const replacement = workers[1]!;
    if (fails) response.reject(new Error("Late host failure"));
    else response.resolve("late host result");
    await Promise.resolve();
    expect(replacement.messages.map((message) => message.type)).toEqual(["run"]);
    replacement.receive({
      type: "done",
      runId: replacement.runId(),
      outcome: { ok: true, value: 42, logs: [] },
    });
    expect(await next).toEqual({ ok: true, value: 42, logs: [] });
    runner.dispose();
  });
}

test("disposing settles all pending runs and clears the running count", async () => {
  const { runner, workers } = fixture();
  const first = runner.run("pending", {});
  const second = runner.run("also pending", {});
  runner.dispose();
  expect(await Promise.all([first, second])).toEqual([
    { ok: false, message: "The interface was closed.", logs: [] },
    { ok: false, message: "The interface was closed.", logs: [] },
  ]);
  expect(workers[0]!.terminated).toBe(true);
  expect(runner.status().running).toBe(0);
});
