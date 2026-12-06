import { QueryClient, QueryObserver, type QueryKey } from "@tanstack/react-query";

import { queryKeys } from "../keys";
import { createRealtimeHealth } from "../realtime/health";
import { refreshAfterInterfaceWrite } from "./tool-writes";
import { expect, test } from "bun:test";

const views: QueryKey[] = [
  queryKeys.conversationList("org"),
  queryKeys.projects("org"),
  queryKeys.tables("org"),
  queryKeys.organizationSummary("org"),
];

async function readsAfterWrite(live: boolean) {
  const health = createRealtimeHealth();
  const connection = health.open("org");
  if (live) connection.update({ socket: "connected", health: "fresh" });
  const client = new QueryClient();
  let reads = 0;
  const read = async () => ++reads;
  const stops = views.map((queryKey) =>
    new QueryObserver(client, {
      queryKey,
      initialData: 0,
      staleTime: Infinity,
      queryFn: read,
    }).subscribe(() => {}),
  );
  try {
    await refreshAfterInterfaceWrite(client, "org", health);
    return reads;
  } finally {
    stops.forEach((stop) => stop());
    client.clear();
  }
}

test("an interface write leaves refreshes to its hints while realtime is live", async () => {
  expect(await readsAfterWrite(true)).toBe(0);
});

test("an interface write reads every workspace view again while realtime is not live", async () => {
  expect(await readsAfterWrite(false)).toBe(views.length);
});
