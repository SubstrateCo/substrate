import { QueryClient } from "@tanstack/react-query";

import { subscribeDraftAccess } from "./draft-access";
import type { listConversations } from "@/api/messaging/requests";
import { queryKeys } from "@/queries/keys";
import { expect, test } from "bun:test";

const organizationId = "org";
const draftKey = (conversationId: string) => `${organizationId}:${conversationId}:channel`;

function watch(client: QueryClient, conversationIds: string[], visibleMissing: string[] = []) {
  const calls: string[][] = [];
  // SAFETY: draft access reads only the ID and kind from these selected-response fixtures.
  const load = (async ({ data }) =>
    visibleMissing.includes(data.conversationId ?? "")
      ? [{ id: data.conversationId, kind: "channel", archived: true }]
      : []) as typeof listConversations;
  subscribeDraftAccess(
    client,
    organizationId,
    (accessible) => {
      calls.push(conversationIds.filter((id) => accessible(draftKey(id))));
    },
    load,
  );
  return { calls };
}

async function fail(client: QueryClient, queryKey: readonly unknown[], error: Error) {
  await client
    // oxlint-disable-next-line @tanstack/query/exhaustive-deps -- The test fails a fixed key on purpose; the error is the outcome, not an input.
    .query({ queryKey, queryFn: () => Promise.reject(error), retry: false })
    .catch(() => {});
}

test("a list read confirms missing-channel access before revoking its draft and keeps known discussions", async () => {
  const client = new QueryClient();
  client.setQueryData(queryKeys.conversationList(organizationId, "discussion"), [
    { id: "discussion", kind: "discussion" },
  ]);
  const { calls } = watch(client, ["channel", "left", "discussion"]);
  client.setQueryData(queryKeys.conversationList(organizationId), [{ id: "channel" }]);
  await client.query({ queryKey: queryKeys.conversationList(organizationId, "left") });
  expect(calls).toEqual([
    ["channel", "left", "discussion"],
    ["channel", "discussion"],
  ]);
});

test("an archived channel omitted from the active list keeps its draft after a direct access check", async () => {
  const client = new QueryClient();
  const { calls } = watch(client, ["archived"], ["archived"]);
  client.setQueryData(queryKeys.conversationList(organizationId), []);
  await client.query({ queryKey: queryKeys.conversationList(organizationId, "archived") });
  expect(calls).toEqual([["archived"], ["archived"]]);
  client.setQueryData(queryKeys.conversationList(organizationId, "archived"), []);
  expect(calls.at(-1)).toEqual([]);
});

test("a selected read revokes only the selected conversation's draft", () => {
  const client = new QueryClient();
  const { calls } = watch(client, ["first", "second"]);
  client.setQueryData(queryKeys.conversationList(organizationId, "first"), []);
  expect(calls).toEqual([["second"]]);
});

test("network failures revoke nothing, and losing the organization revokes every draft", async () => {
  const client = new QueryClient();
  const { calls } = watch(client, ["channel"]);
  await fail(client, queryKeys.conversationList(organizationId), new Error("Offline"));
  await fail(client, queryKeys.organizationSummary(organizationId), new Error("Offline"));
  expect(calls).toEqual([]);
  await fail(
    client,
    queryKeys.organizationSummary(organizationId),
    Object.assign(new Error("Forbidden"), { status: 403 }),
  );
  expect(calls).toEqual([[]]);
});

test("reads of another organization or of other conversation keys revoke nothing", () => {
  const client = new QueryClient();
  const { calls } = watch(client, ["channel"]);
  client.setQueryData(queryKeys.conversationList("other"), []);
  client.setQueryData(queryKeys.managedConversations(organizationId), []);
  expect(calls).toEqual([]);
});
