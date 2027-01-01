import type { RealtimeEvent } from "@substrate/contracts/realtime";

import { QueryClient, QueryObserver } from "@tanstack/react-query";

import { conversationsQueryOptions } from "../../messaging/options";
import { coveredReady, testChange, testRealtimeCache } from "../test-support";
import { loadQueryBeforeRealtime } from "./query-loader";
import * as messaging from "@/api/messaging/requests";
import type { Conversation } from "@/lib/messaging/conversations";
import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";

// SAFETY: replay checks only membership targets; the view assertions read IDs and names.
const row = (name: string) => ({ id: "channel", name, subject: null }) as Conversation;

function directory() {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  const options = conversationsQueryOptions("org");
  const read = spyOn(messaging, "listConversations").mockResolvedValue([row("Loaded")]);
  const observe = () => new QueryObserver(client, options).subscribe(() => {});
  return { client, options, read, observe };
}

const membershipReady = (ageMs = 150) =>
  coveredReady({
    changes: [
      {
        ...testChange({
          domain: "messaging",
          scope: "members",
          conversationId: "channel",
        }),
        ageMs,
      },
    ],
  });

async function replay(
  { client, observe }: ReturnType<typeof directory>,
  ready: RealtimeEvent = membershipReady(),
) {
  const stop = observe();
  const cache = testRealtimeCache(client, { now: () => 200 });
  try {
    await cache.receive(ready);
  } finally {
    cache.dispose();
    stop();
  }
}

describe("Messages directory replay", () => {
  let f: ReturnType<typeof directory>;
  beforeEach(() => {
    f = directory();
  });
  afterEach(() => {
    f.client.clear();
    mock.restore();
  });

  test("a loader read after a membership hint is reused when realtime starts later", async () => {
    await loadQueryBeforeRealtime(f.client, f.options, () => 100);
    await replay(f);
    expect(f.client.getQueryData(f.options.queryKey)).toEqual([row("Loaded")]);
    expect(f.read).toHaveBeenCalledTimes(1);
  });

  test("a membership hint after the loader started still refreshes the directory", async () => {
    await loadQueryBeforeRealtime(f.client, f.options, () => 100);
    f.read.mockResolvedValue([row("Renamed")]);
    await replay(f, membershipReady(50));
    expect(f.client.getQueryData(f.options.queryKey)).toEqual([row("Renamed")]);
    expect(f.read).toHaveBeenCalledTimes(2);
  });

  test("a loader read outside replay coverage is refreshed", async () => {
    await loadQueryBeforeRealtime(f.client, f.options, () => 100);
    f.read.mockResolvedValue([row("Renamed")]);
    await replay(f, coveredReady({ coveredMs: 50 }));
    expect(f.client.getQueryData(f.options.queryKey)).toEqual([row("Renamed")]);
    expect(f.read).toHaveBeenCalledTimes(2);
  });

  test("ready without replay still refreshes a proven loader read", async () => {
    await loadQueryBeforeRealtime(f.client, f.options, () => 100);
    f.read.mockResolvedValue([row("Renamed")]);
    await replay(f, { version: 1, type: "ready" });
    expect(f.client.getQueryData(f.options.queryKey)).toEqual([row("Renamed")]);
    expect(f.read).toHaveBeenCalledTimes(2);
  });

  test("a loader cache hit does not certify an unknown snapshot", async () => {
    f.client.setQueryData(f.options.queryKey, [row("Unknown")]);
    await loadQueryBeforeRealtime(f.client, f.options, () => 100);
    expect(f.read).not.toHaveBeenCalled();
    await replay(f);
    expect(f.client.getQueryData(f.options.queryKey)).toEqual([row("Loaded")]);
    expect(f.read).toHaveBeenCalledTimes(1);
  });

  test("joining an earlier fetch does not certify its unknown start", async () => {
    const pending = Promise.withResolvers<Conversation[]>();
    f.read.mockImplementationOnce(() => pending.promise);
    const earlier = f.client.query(f.options);
    const loader = loadQueryBeforeRealtime(f.client, f.options, () => 100);
    pending.resolve([row("Earlier")]);
    await Promise.all([earlier, loader]);
    await replay(f);
    expect(f.client.getQueryData(f.options.queryKey)).toEqual([row("Loaded")]);
    expect(f.read).toHaveBeenCalledTimes(2);
  });

  test("a manual write during the loader read leaves its provenance unknown", async () => {
    const pending = Promise.withResolvers<Conversation[]>();
    f.read.mockImplementationOnce(() => pending.promise);
    const loader = loadQueryBeforeRealtime(f.client, f.options, () => 100);
    f.client.setQueryData(f.options.queryKey, [row("Patched")]);
    pending.resolve([row("First response")]);
    await loader;
    await replay(f);
    expect(f.client.getQueryData(f.options.queryKey)).toEqual([row("Loaded")]);
    expect(f.read).toHaveBeenCalledTimes(2);
  });

  test("cancellation cannot apply a newer start to a restored loader snapshot", async () => {
    await loadQueryBeforeRealtime(f.client, f.options, () => 100);
    const pending = Promise.withResolvers<Conversation[]>();
    f.read.mockImplementationOnce(() => pending.promise);
    const cancelled = f.client.query({ ...f.options, staleTime: 0 });
    await f.client.cancelQueries({ queryKey: f.options.queryKey, exact: true });
    await cancelled;
    pending.resolve([row("Cancelled response")]);
    f.read.mockResolvedValue([row("Latest")]);
    await replay(f);
    expect(f.client.getQueryData(f.options.queryKey)).toEqual([row("Latest")]);
    expect(f.read).toHaveBeenCalledTimes(3);
  });

  test("ready during the initial loader waits and reads an update that its snapshot missed", async () => {
    const pending = Promise.withResolvers<Conversation[]>();
    f.read.mockImplementationOnce(() => pending.promise);
    const loader = loadQueryBeforeRealtime(f.client, f.options, () => 100);
    const stop = f.observe();
    const health: string[] = [];
    const cache = testRealtimeCache(f.client, {
      now: () => 200,
      onHealth: (value) => health.push(value),
    });
    try {
      f.read.mockResolvedValue([row("Updated while loading")]);
      const ready = cache.receive(membershipReady(50));
      expect(health).toEqual(["syncing"]);
      pending.resolve([row("Earlier snapshot")]);
      await Promise.all([loader, ready]);
      expect(f.client.getQueryData(f.options.queryKey)).toEqual([row("Updated while loading")]);
      expect(f.read).toHaveBeenCalledTimes(2);
      expect(health).toEqual(["syncing", "fresh"]);
    } finally {
      pending.resolve([]);
      cache.dispose();
      stop();
    }
  });

  test("a silently replaced loader fetch does not certify the replacement", async () => {
    f.client.setQueryData(f.options.queryKey, [row("Earlier")]);
    const pending = Promise.withResolvers<Conversation[]>();
    f.read.mockImplementationOnce(() => pending.promise);
    const stop = f.observe();
    try {
      await f.client.invalidateQueries({ queryKey: f.options.queryKey, refetchType: "none" });
      const loader = loadQueryBeforeRealtime(f.client, f.options, () => 100);
      const query = f.client.getQueryCache().find({ queryKey: f.options.queryKey, exact: true })!;
      await query.fetch(undefined, { cancelRefetch: true });
      await loader;
      pending.resolve([row("Cancelled")]);
      f.read.mockResolvedValue([row("Latest")]);
      await replay(f);
      expect(f.client.getQueryData(f.options.queryKey)).toEqual([row("Latest")]);
      expect(f.read).toHaveBeenCalledTimes(3);
    } finally {
      stop();
    }
  });
});
