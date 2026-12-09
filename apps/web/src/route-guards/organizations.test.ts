import { ApiError } from "@substrate/contracts/http-result";

import { QueryClient } from "@tanstack/react-query";

import { requireActiveOrganization } from "./organizations";
import { queryKeys } from "@/queries/keys";
import { organizationAppsOptions } from "@/queries/organizations/apps/apps";
import { expect, spyOn, test } from "bun:test";

test("an expired cached trial cannot admit a deep link even with an infinite stale time", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  client.setQueryData(queryKeys.organizationSummary("org"), {
    id: "org",
    billing: {
      state: "trial",
      trialEndsAt: "2026-12-08T12:00:00.000Z",
      serverNow: "2026-12-08T12:00:00.000Z",
      billingSetUp: false,
    },
  });
  const query = client.query.bind(client);
  // Keep the real cache, but replace the HTTP read with the server's expired-trial response.
  const read = spyOn(client, "query").mockImplementation((options) =>
    query({
      ...options,
      queryFn: async () => {
        throw new ApiError("BILLING_REQUIRED", "Subscribe to open the workspace.", 402);
      },
    }),
  );
  try {
    const result = await requireActiveOrganization(client, "org").catch((error: Error) => error);
    expect(result).toMatchObject({
      options: { to: "/billing-locked" },
    });
  } finally {
    read.mockRestore();
    client.clear();
  }
});

test("the workspace read seeds the app settings, so the frame reads no apps request", async () => {
  const client = new QueryClient();
  const apps = { organizationId: "org", enabledApps: ["tasks" as const] };
  // The current-workspace response, as a window start reads it.
  client.setQueryData(queryKeys.organizationSummary("org"), {
    id: "org",
    name: "Org",
    logo: null,
    role: "member",
    actorId: "actor",
    apps,
  });
  await requireActiveOrganization(client, "org", { userId: "user" });
  let reads = 0;
  // The frame loader's read.
  const loaded = await client.query({
    ...organizationAppsOptions("org", "user"),
    staleTime: "static",
    queryFn: async () => {
      reads++;
      return apps;
    },
  });
  expect(loaded).toEqual(apps);
  expect(reads).toBe(0);
  client.clear();
});
