import { QueryClient } from "@tanstack/react-query";

import { agentCatalogQueryOptions, ownAgentStatusQueryOptions } from "./catalog";
import { expect, test } from "bun:test";

const userId = "user-1";

test("the person card loads the agents list for the owner only when it is not cached", () => {
  const client = new QueryClient();
  expect(ownAgentStatusQueryOptions(client, { userId, isOwner: true }).enabled).toBe(true);
  // Once the list is cached, by the Agents area or a picker, later hovers read it and send nothing.
  client.setQueryData(agentCatalogQueryOptions(userId).queryKey, {
    agents: [],
    organizations: [],
    runSettings: [],
    serverUrl: "https://api.example.com",
  });
  expect(ownAgentStatusQueryOptions(client, { userId, isOwner: true }).enabled).toBe(false);
});

test("the person card never loads the agents list for another viewer", () => {
  const client = new QueryClient();
  expect(ownAgentStatusQueryOptions(client, { userId, isOwner: false }).enabled).toBe(false);
});
