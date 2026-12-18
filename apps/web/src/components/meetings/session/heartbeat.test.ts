import { startHeartbeat } from "./use-meeting-lifecycle";
import { afterEach, expect, mock, test, vi } from "bun:test";

afterEach(() => vi.useRealTimers());

test("a slow heartbeat cannot overlap and a stopped session ignores its late completion", async () => {
  vi.useFakeTimers();
  const pending = Promise.withResolvers<void>();
  let requests = 0;
  const outcomes: string[] = [];
  const heartbeat = () => {
    requests++;
    return pending.promise;
  };
  const stop = startHeartbeat(
    { heartbeat },
    {
      onSuccess: () => outcomes.push("success"),
      onFailure: () => outcomes.push("failure"),
    },
  );
  try {
    vi.advanceTimersByTime(15_000);
    expect(requests).toBe(1);
    stop();
    pending.resolve();
    await pending.promise;
    vi.advanceTimersByTime(15_000);
    expect(requests).toBe(1);
    expect(outcomes).toEqual([]);
  } finally {
    stop();
  }
});

test("a successful heartbeat clears the consecutive-failure count", async () => {
  vi.useFakeTimers();
  const heartbeat = mock()
    .mockRejectedValueOnce(new Error("offline"))
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce(undefined)
    .mockRejectedValueOnce(new Error("offline"));
  const failures: number[] = [];
  const success = mock();
  const stop = startHeartbeat(
    { heartbeat },
    { onSuccess: success, onFailure: (_error, count) => failures.push(count) },
  );
  try {
    for (let index = 0; index < 4; index++) {
      vi.advanceTimersByTime(5_000);
      await Promise.resolve();
    }
    expect(failures).toEqual([1, 2, 1]);
    expect(success).toHaveBeenCalledTimes(1);
  } finally {
    stop();
  }
});
