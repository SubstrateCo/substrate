import { QueryClient } from "@tanstack/react-query";

import { signOutAndClear } from "./sign-out";
import { expect, test } from "bun:test";
import { rejects } from "node:assert/strict";

test("sign-out clears organization data even when the auth request fails", async () => {
  const client = new QueryClient();
  client.setQueryData(["operator", "alice", "organizations", "private"], { name: "Private" });

  const failure = new Error("Offline");
  await rejects(
    signOutAndClear(client, () => Promise.reject(failure)),
    (error) => error === failure,
  );

  expect(client.getQueryData(["operator", "alice", "organizations", "private"])).toBeUndefined();
  expect(client.getQueryCache().getAll()).toHaveLength(0);
});

test("a pending organization response cannot restore private data after sign-out", async () => {
  const client = new QueryClient();
  let finish!: (value: { name: string }) => void;
  const request = client
    .query({
      queryKey: ["operator", "alice", "organizations", "private"],
      queryFn: ({ signal }) => {
        signal.throwIfAborted();
        return new Promise<{ name: string }>((resolve) => {
          finish = resolve;
        });
      },
    })
    .catch(() => undefined);

  await signOutAndClear(client, () => Promise.resolve());
  finish({ name: "Private" });
  await request;

  expect(client.getQueryCache().getAll()).toHaveLength(0);
});
