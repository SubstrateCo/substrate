import { QueryClient } from "@tanstack/react-query";

import { requireActiveOrganization } from "./organizations";
import { queryKeys } from "@/queries/keys";
import { organizationAppsOptions } from "@/queries/organizations/apps/apps";
import { expect, test } from "bun:test";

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
