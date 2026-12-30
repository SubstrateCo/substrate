import type { HarnessKind, HarnessModelCatalog } from "@substrate/contracts/harness-runtime";

import type { AgentDetection } from "../acp/detect/detect.ts";
import { detected, missing } from "../install/test-support.ts";
import { runLifecycle } from "../native.ts";
import { nativeCall } from "../native.ts";
import { createHarnessReadiness } from "./readiness.ts";
import { expect, test } from "bun:test";
import { Effect, Fiber } from "effect";

const ready = (harness: HarnessKind): HarnessModelCatalog => ({
  harness,
  status: "ready",
  models: [{ id: "model", name: "Model" }],
  checkedAt: 0,
});

function fixture(
  options: {
    detect?: (harness: HarnessKind) => Promise<AgentDetection>;
    discover?: (
      harness: HarnessKind,
      directory: string,
      signal: AbortSignal,
    ) => Promise<HarnessModelCatalog>;
    latest?: (harness: HarnessKind) => Promise<string | undefined>;
    busy?: (harness: HarnessKind) => boolean;
    updating?: () => boolean;
  } = {},
) {
  let now = 0;
  const detections: HarnessKind[] = [];
  const probes: string[] = [];
  const changes: HarnessKind[] = [];
  const state = createHarnessReadiness({
    now: () => now,
    detect: (harness) =>
      nativeCall(async () => {
        detections.push(harness);
        return options.detect?.(harness) ?? detected(harness, "3.0.0");
      }),
    discover: ({ harness }, directory, signal) =>
      nativeCall(async () => {
        probes.push(`${harness}:${directory}`);
        return options.discover?.(harness, directory, signal) ?? ready(harness);
      }),
    latest: (kind) => nativeCall(async () => options.latest?.(kind)),
    isBusy: options.busy ?? (() => false),
    isUpdating: options.updating ?? (() => false),
    onChange: (harness) => changes.push(harness),
  });
  return {
    state,
    detections,
    probes,
    changes,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

test("cold readiness publishes one harness without waiting for a slow sibling or a release request", async () => {
  const slow = Promise.withResolvers<AgentDetection>();
  const release = Promise.withResolvers<string | undefined>();
  const lookups: HarnessKind[] = [];
  const f = fixture({
    detect: async (harness) => (harness === "codex" ? slow.promise : detected(harness, "3.0.0")),
    latest: (harness) => {
      lookups.push(harness);
      return release.promise;
    },
  });
  try {
    expect(await runLifecycle(f.state.inspect())).toEqual([]);
    expect(await runLifecycle(f.state.models("claude", "account"))).toEqual(ready("claude"));
    expect(await runLifecycle(f.state.inspect())).toContainEqual({
      harness: "claude",
      available: true,
      version: "3.0.0",
      checkedAt: 0,
      docsUrl: "https://code.claude.com/docs/en/setup",
    });
    expect((await runLifecycle(f.state.inspect())).some((entry) => entry.harness === "codex")).toBe(
      false,
    );
    // Budget: one detection and one ACP probe for this ready harness, no second detection.
    expect(f.detections.filter((harness) => harness === "claude")).toHaveLength(1);
    expect(f.probes).toEqual(["claude:account"]);
    release.resolve("3.1.0");
    slow.resolve(missing("codex"));
    await runLifecycle(f.state.models("codex", "account"));
    expect(f.probes).toEqual(["claude:account"]);
    expect(lookups).not.toContain("codex");
    const inspections = await runLifecycle(f.state.inspect());
    expect(inspections.find((entry) => entry.harness === "claude")?.update).toMatchObject({
      latest: "3.1.0",
      required: false,
    });
  } finally {
    release.resolve(undefined);
    slow.resolve(missing("codex"));
    await runLifecycle(f.state.dispose());
  }
});

test("a cached update checks current session activity once per inspection", async () => {
  let busy = false;
  let checks = 0;
  const f = fixture({
    latest: async (harness) => (harness === "claude" ? "3.1.0" : undefined),
    busy: () => {
      checks++;
      return busy;
    },
  });
  try {
    await runLifecycle(f.state.models("claude", "account"));
    const first = await runLifecycle(f.state.inspect());
    busy = true;
    const second = await runLifecycle(f.state.inspect());
    expect(first.find((entry) => entry.harness === "claude")?.update?.busy).toBe(false);
    expect(second.find((entry) => entry.harness === "claude")?.update?.busy).toBe(true);
    expect(checks).toBe(2);
  } finally {
    await runLifecycle(f.state.dispose());
  }
});

test("concurrent consumers and a warm revisit share one detection and one native probe per directory", async () => {
  const f = fixture();
  try {
    const results = await Promise.all([
      runLifecycle(f.state.models("claude", "account")),
      runLifecycle(f.state.models("claude", "account")),
    ]);
    expect(results).toEqual([ready("claude"), ready("claude")]);
    expect(await runLifecycle(f.state.models("claude", "account"))).toEqual(ready("claude"));
    expect(f.detections).toEqual(["claude"]);
    expect(f.probes).toEqual(["claude:account"]);
    await runLifecycle(f.state.models("claude", "other-agent-folder"));
    expect(f.probes).toEqual(["claude:account", "claude:other-agent-folder"]);
  } finally {
    await runLifecycle(f.state.dispose());
  }
});

test("refresh clears detection and models without announcing the eviction", async () => {
  const f = fixture();
  try {
    await runLifecycle(f.state.models("claude", "account"));
    f.changes.length = 0;
    expect(await runLifecycle(f.state.inspect(true))).toEqual([]);
    await runLifecycle(f.state.models("claude", "account"));
    expect(f.changes.filter((kind) => kind === "claude")).toHaveLength(1);
    expect(f.probes).toEqual(["claude:account", "claude:account"]);
  } finally {
    await runLifecycle(f.state.dispose());
  }
});

test("explicit invalidation discards in-flight models and a late old result cannot become the cached account", async () => {
  const old = Promise.withResolvers<HarnessModelCatalog>();
  const started = Promise.withResolvers<void>();
  let first = true;
  const f = fixture({
    discover: async (harness) => {
      if (first) {
        first = false;
        started.resolve();
        return old.promise;
      }
      return { harness, status: "sign-in", models: [] };
    },
  });
  try {
    const stale = runLifecycle(f.state.models("claude", "account"));
    await started.promise;
    f.state.invalidate("claude");
    const current = await runLifecycle(f.state.models("claude", "account"));
    expect(current.status).toBe("sign-in");
    old.resolve(ready("claude"));
    await stale;
    expect((await runLifecycle(f.state.models("claude", "account"))).status).toBe("sign-in");
    expect(f.probes).toEqual(["claude:account", "claude:account"]);
  } finally {
    old.resolve(ready("claude"));
    await runLifecycle(f.state.dispose());
  }
});

test("expired models recheck detection and authentication while fresh models spend no native work", async () => {
  const f = fixture();
  try {
    await runLifecycle(f.state.models("claude", "account"));
    f.advance(5 * 60_000);
    await runLifecycle(f.state.models("claude", "account"));
    expect(f.detections).toEqual(["claude", "claude"]);
    expect(f.probes).toEqual(["claude:account", "claude:account"]);
  } finally {
    await runLifecycle(f.state.dispose());
  }
});

test("an auth change discards every directory's catalog without repeating fresh CLI detection", async () => {
  let authenticated = true;
  const f = fixture({
    discover: async (harness) =>
      authenticated ? ready(harness) : { harness, status: "sign-in", models: [] },
  });
  try {
    await runLifecycle(f.state.models("claude", "account"));
    await runLifecycle(f.state.models("claude", "agent-folder"));
    authenticated = false;
    f.state.invalidateModels("claude");
    expect((await runLifecycle(f.state.models("claude", "account"))).status).toBe("sign-in");
    expect((await runLifecycle(f.state.models("claude", "agent-folder"))).status).toBe("sign-in");
    expect(f.detections).toEqual(["claude"]);
    expect(f.probes).toHaveLength(4);
  } finally {
    await runLifecycle(f.state.dispose());
  }
});

test("disposing readiness aborts native discovery and prevents late status hints", async () => {
  const started = Promise.withResolvers<AbortSignal>();
  const release = Promise.withResolvers<HarnessModelCatalog>();
  const latest = Promise.withResolvers<string | undefined>();
  const f = fixture({
    latest: () => latest.promise,
    discover: async (_harness, _directory, signal) => {
      started.resolve(signal);
      return release.promise;
    },
  });
  const pending = runLifecycle(f.state.models("claude", "account"));
  const signal = await started.promise;
  const changes = f.changes.length;
  await runLifecycle(f.state.dispose());
  expect(signal.aborted).toBe(true);
  release.resolve(ready("claude"));
  latest.resolve("3.1.0");
  expect((await pending).status).toBe("unavailable");
  expect(f.changes).toHaveLength(changes);
  expect(await runLifecycle(f.state.inspect())).toEqual([]);
});

test("an updater waits for an invalidated probe to release the CLI", async () => {
  const started = Promise.withResolvers<AbortSignal>();
  const release = Promise.withResolvers<HarnessModelCatalog>();
  const f = fixture({
    discover: async (_harness, _directory, signal) => {
      started.resolve(signal);
      return release.promise;
    },
  });
  const models = runLifecycle(f.state.models("claude", "account"));
  const signal = await started.promise;
  f.state.invalidateModels("claude");
  const stopping = Effect.runFork(f.state.stopProbes("claude"));
  try {
    expect(signal.aborted).toBe(true);
    expect(stopping.pollUnsafe()).toBeUndefined();
  } finally {
    release.resolve(ready("claude"));
    await runLifecycle(Fiber.join(stopping));
    await runLifecycle(f.state.dispose());
  }
  expect((await models).status).toBe("unavailable");
});

test("an updater drains warm native probes and no consumer can restart them while it runs", async () => {
  const started = Promise.withResolvers<AbortSignal>();
  const release = Promise.withResolvers<HarnessModelCatalog>();
  let updating = false;
  const f = fixture({
    updating: () => updating,
    discover: async (_harness, _directory, signal) => {
      started.resolve(signal);
      return release.promise;
    },
  });
  const models = runLifecycle(f.state.models("claude", "account"));
  const signal = await started.promise;
  updating = true;
  let drained = false;
  const stopping = runLifecycle(f.state.stopProbes("claude")).then(() => {
    drained = true;
  });
  try {
    expect(signal.aborted).toBe(true);
    expect((await runLifecycle(f.state.models("claude", "account"))).status).toBe("unavailable");
    expect(f.probes).toEqual(["claude:account"]);
    expect(drained).toBe(false);
  } finally {
    release.resolve(ready("claude"));
    await stopping;
    await models;
    await runLifecycle(f.state.dispose());
  }
  expect(drained).toBe(true);
});
