import { DraftCheckTimeout } from "../updates/install-preparation.ts";
import { createCacheRecovery } from "./recovery.ts";
import { expect, test } from "bun:test";

function fixture(answers: number[], failure?: Error) {
  const state = { records: 0, media: 0, reloads: 0, reopens: 0, offline: false, locked: false };
  const window = {
    isDestroyed: () => false,
    webContents: {
      isDestroyed: () => false,
      isCrashed: () => false,
      getURL: () => (state.offline ? "file:///offline.html" : "https://workspace.test"),
      reloadIgnoringCache: () => state.reloads++,
    },
  };
  const recover = createCacheRecovery({
    window: () => window,
    offlineURL: "file:///offline.html",
    reopen: async () => {
      state.reopens++;
    },
    ask: async () => ({ response: answers.shift() ?? 0 }),
    clearRecords: async () => {
      state.records++;
      if (state.locked) throw new Error("locked");
    },
    clearMedia: async () => {
      state.media++;
    },
    prepare: async () => {
      if (failure) throw failure;
    },
  });
  return { state, recover };
}

test("cancel leaves both caches intact and concurrent resets share one confirmation", async () => {
  const { state, recover } = fixture([0, 1, 1]);
  await recover();
  expect(state).toMatchObject({ records: 0, media: 0, reloads: 0 });
  await Promise.all([recover(), recover()]);
  expect(state).toMatchObject({ records: 1, media: 1, reloads: 1 });
});

test("recovery leaves the offline page without a renderer or draft IPC", async () => {
  const { state, recover } = fixture([1], new Error("no IPC"));
  state.offline = true;
  await recover();
  expect(state).toMatchObject({ records: 1, media: 1, reopens: 1, reloads: 0 });
});

test("a draft refusal is final; only timeout permits an explicit override", async () => {
  const refused = fixture([1, 1], new Error("declined"));
  await refused.recover();
  expect(refused.state.reloads).toBe(0);
  const timed = fixture([1, 0, 1, 1], new DraftCheckTimeout());
  await timed.recover();
  expect(timed.state.reloads).toBe(0);
  await timed.recover();
  expect(timed.state.reloads).toBe(1);
});

test("a locked database still clears previews and requires consent to reload", async () => {
  const { state, recover } = fixture([1, 0, 1, 1]);
  state.locked = true;
  await recover();
  expect(state).toMatchObject({ media: 1, reloads: 0 });
  await recover();
  expect(state.reloads).toBe(1);
});
