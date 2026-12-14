import type { HarnessInstallState } from "@substrate/contracts/harness-runtime";
import type { HarnessAPI } from "@substrate/contracts/harness/ipc";

import { QueryClient } from "@tanstack/react-query";

import { harnessInstallQueryOptions } from "./install";
import { afterEach, expect, test } from "bun:test";

const jobId = "b0b52e27-74ee-4ab7-87cc-26c304068de3";
const state = (input: Partial<HarnessInstallState>): HarnessInstallState => ({
  jobId,
  harness: "claude",
  action: "update",
  status: "running",
  output: "",
  cursor: 0,
  hasMore: false,
  outputTruncated: false,
  ...input,
});

const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
afterEach(() => {
  if (originalWindow) Object.defineProperty(globalThis, "window", originalWindow);
  else Reflect.deleteProperty(globalThis, "window");
});

test("a terminal update drains unread output before its query stops polling", async () => {
  const cursors: number[] = [];
  const bridge: Pick<HarnessAPI, "readInstall"> = {
    async readInstall({ cursor }) {
      cursors.push(cursor);
      return cursor === 6
        ? state({ status: "failed", output: "middle", cursor: 12, hasMore: true })
        : state({ status: "failed", output: "\nFinal diagnostic", cursor: 29 });
    },
  };
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: { substrateHarness: bridge },
  });
  const client = new QueryClient();
  try {
    const options = harnessInstallQueryOptions("user", "org", jobId, () =>
      state({ output: "start\n", cursor: 6 }),
    );
    const result = await client.query(options);
    expect(result.output).toBe("start\nmiddle\nFinal diagnostic");
    expect(result).toMatchObject({ status: "failed", hasMore: false, cursor: 29 });
    expect(cursors).toEqual([6, 12]);
  } finally {
    client.clear();
  }
});

test("a running update reads one bounded page instead of chasing live output", async () => {
  let reads = 0;
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      substrateHarness: {
        async readInstall() {
          reads++;
          return state({ output: "latest", cursor: 6, hasMore: true });
        },
      },
    },
  });
  const client = new QueryClient();
  try {
    const result = await client.query(
      harnessInstallQueryOptions("user", "org", jobId, () => undefined),
    );
    expect(reads).toBe(1);
    expect(result).toMatchObject({ status: "running", output: "latest", hasMore: true });
  } finally {
    client.clear();
  }
});
