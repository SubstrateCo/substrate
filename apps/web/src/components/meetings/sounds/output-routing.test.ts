import { createOutputRouting } from "./output-routing";
import { expect, test } from "bun:test";

function deferred() {
  let finish: () => void = () => {};
  const promise = new Promise<void>((resolve) => {
    finish = resolve;
  });
  return { promise, finish: () => finish() };
}

test("a preference supplied before activation is applied when an output is attached", async () => {
  const routing = createOutputRouting(() => {});
  const applied: string[] = [];
  expect(await routing.setOutputDevice("speaker-1")).toBe("pending");
  await routing.attach({
    setSinkId: async (id) => {
      applied.push(id);
    },
  });
  expect(applied).toEqual(["speaker-1"]);
  expect(routing.getOutputStatus()).toBe("ready");
  await routing.setOutputDevice("");
  expect(applied).toEqual(["speaker-1", ""]);
  expect(routing.getOutputStatus()).toBe("default");
});

test("unsupported routing reports a default-device fallback without losing the preference", async () => {
  const routing = createOutputRouting(() => {});
  await routing.setOutputDevice("speaker-1");
  expect(await routing.attach(null)).toBe("unsupported");
  const applied: string[] = [];
  await routing.attach({
    setSinkId: async (id) => {
      applied.push(id);
    },
  });
  expect(applied).toEqual(["speaker-1"]);
  expect(await routing.setOutputDevice("")).toBe("default");
});

test("denied routing resets the old output to default and reports the fallback", async () => {
  const routing = createOutputRouting(() => {});
  const applied: string[] = [];
  await routing.attach({
    setSinkId: async (id) => {
      applied.push(id);
      if (id === "denied") {
        const error = new Error("Permission denied");
        error.name = "NotAllowedError";
        throw error;
      }
    },
  });
  await routing.setOutputDevice("old-speaker");
  expect(await routing.setOutputDevice("denied")).toBe("denied");
  expect(applied.slice(-2)).toEqual(["denied", ""]);
});

test("a failed default fallback reports unavailable rather than claiming default output", async () => {
  const routing = createOutputRouting(() => {});
  await routing.setOutputDevice("missing-speaker");
  expect(
    await routing.attach({
      setSinkId: () => Promise.reject(new Error("Device unavailable")),
    }),
  ).toBe("unavailable");
});

test("an in-flight stale device change cannot win over the latest preference", async () => {
  const routing = createOutputRouting(() => {});
  const started = deferred();
  const operation = deferred();
  const applied: string[] = [];
  await routing.attach({
    setSinkId: async (id) => {
      applied.push(id);
      if (id === "old") {
        started.finish();
        await operation.promise;
      }
    },
  });
  const old = routing.setOutputDevice("old");
  await started.promise;
  const latest = routing.setOutputDevice("latest");
  expect(routing.getOutputStatus()).toBe("pending");
  operation.finish();
  await Promise.all([old, latest]);
  expect(applied).toEqual(["", "old", "latest"]);
  expect(routing.getOutputStatus()).toBe("ready");
});

test("dispose rejects queued device changes and ignores an in-flight failure", async () => {
  const routing = createOutputRouting(() => {});
  const started = deferred();
  const operation = deferred();
  const applied: string[] = [];
  await routing.attach({
    setSinkId: async (id) => {
      applied.push(id);
      if (id === "old") {
        started.finish();
        await operation.promise;
        throw new Error("Device removed");
      }
    },
  });
  const old = routing.setOutputDevice("old");
  await started.promise;
  const queued = routing.setOutputDevice("next-account");
  routing.dispose();
  operation.finish();
  await Promise.all([old, queued]);
  expect(applied).toEqual(["", "old"]);
  expect(routing.getOutputStatus()).toBe("disposed");
  expect(await routing.setOutputDevice("another")).toBe("disposed");
});
