import { QueryClient } from "@tanstack/react-query";

import { externalAssistantsQueryOptions, ownAssistantStatusQueryOptions } from "./catalog";
import { expect, test } from "bun:test";

const scope = { userId: "user-1", organizationId: "org-1" };

test("the person card loads the assistants list for the owner only when it is not cached", () => {
  const client = new QueryClient();
  expect(ownAssistantStatusQueryOptions(client, { ...scope, isOwner: true }).enabled).toBe(true);
  // Once the list is cached, later hovers read it and send nothing.
  client.setQueryData(externalAssistantsQueryOptions(scope.userId, scope.organizationId).queryKey, {
    assistants: [],
    serverUrl: "https://api.example.com",
  });
  expect(ownAssistantStatusQueryOptions(client, { ...scope, isOwner: true }).enabled).toBe(false);
});

test("the person card never loads the assistants list for another viewer", () => {
  const client = new QueryClient();
  expect(ownAssistantStatusQueryOptions(client, { ...scope, isOwner: false }).enabled).toBe(false);
});
