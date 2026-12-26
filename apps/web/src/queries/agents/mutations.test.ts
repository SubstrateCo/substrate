import {
  defaultExecutionLimits,
  type AgentCatalog,
  type AgentConfiguration,
} from "@substrate/contracts/agents";

import { MutationObserver, QueryClient, QueryObserver } from "@tanstack/react-query";

import { countRead, expectInvalidates } from "../test-support";
import { agentAvatarMutationOptions, invalidateAgents } from "./mutations";
import { queryKeys } from "@/queries/keys";
import { expect, test } from "bun:test";

const agent = (id: string, avatar: string): AgentConfiguration => ({
  kind: "harness",
  id,
  organizationId: "org-1",
  name: id,
  instructions: "",
  harness: "opencode",
  enabled: true,
  disabledApps: [],
  substrateGuide: true,
  isDefault: false,
  maxConcurrentTurns: 3,
  executionLimits: defaultExecutionLimits,
  avatar,
});
const catalog = (): AgentCatalog => ({
  agents: [agent("a1", "100000"), agent("a2", "111111")],
  organizations: [],
  runSettings: [],
  serverUrl: "https://api.example.test",
});

test("avatar refresh keeps unrelated active queries quiet", async () => {
  const client = new QueryClient();
  const affected = [
    queryKeys.agents("owner"),
    queryKeys.conversations("org"),
    queryKeys.organizationPeople("org"),
    queryKeys.project("org", "project"),
    queryKeys.recordLabels("org", ["agent"]),
    queryKeys.messages("org", "conversation"),
    queryKeys.conversationReactions("org"),
    queryKeys.messageTargets("org"),
    queryKeys.related("org", "task"),
    [...queryKeys.search("org"), { kinds: ["person", "agent"], query: "" }],
  ];
  const quiet = [
    queryKeys.session,
    queryKeys.contactRecords("org"),
    queryKeys.calendar("org"),
    queryKeys.notifications("org"),
    queryKeys.presence("org"),
    [...queryKeys.search("org"), { kind: "task", query: "" }],
  ];
  const reads = [...affected, ...quiet].map(() => 0);
  const stops = [...affected, ...quiet].map((queryKey, i) => {
    const data = i === 0 ? catalog() : [];
    const read = async () => {
      countRead(reads, i);
      return data;
    };
    return new QueryObserver(client, {
      queryKey,
      initialData: data,
      staleTime: Infinity,
      queryFn: () => read(),
    }).subscribe(() => {});
  });
  try {
    await client.invalidateQueries();
    expect(reads.reduce((sum, count) => sum + count, 0)).toBe(16);
    reads.fill(0);
    await new MutationObserver(client, {
      ...agentAvatarMutationOptions(client, "owner"),
      mutationFn: async () => agent("a1", "100000"),
    }).mutate({ id: "a1", avatar: "100000" });
    expect(reads).toEqual([...affected.map(() => 1), ...quiet.map(() => 0)]);
  } finally {
    stops.forEach((stop) => stop());
    client.clear();
  }
});

test("an avatar choice shows on that agent at once and rolls back when the save fails", async () => {
  const client = new QueryClient();
  const key = queryKeys.agents("owner");
  client.setQueryData(key, catalog());
  const started = Promise.withResolvers<void>();
  const saved = Promise.withResolvers<AgentConfiguration>();
  const options = {
    ...agentAvatarMutationOptions(client, "owner"),
    mutationFn: () => {
      started.resolve();
      return saved.promise;
    },
  };
  try {
    const mutation = new MutationObserver(client, options).mutate({ id: "a1", avatar: "120000" });
    await started.promise;
    const shown = client.getQueryData<AgentCatalog>(key)?.agents;
    expect(shown?.map((item) => item.avatar)).toEqual(["120000", "111111"]);
    saved.reject(new Error("Save failed"));
    await mutation.catch(() => {});
    expect(client.getQueryData<AgentCatalog>(key)).toEqual(catalog());
  } finally {
    client.clear();
  }
});

test("saving an agent or its run settings refreshes this user's agents only", () =>
  expectInvalidates(
    (client) => invalidateAgents(client, "owner"),
    [queryKeys.agents("owner"), queryKeys.skillCatalog("owner", "query")],
    [
      queryKeys.agentWork("owner", "org"),
      queryKeys.conversations("org"),
      queryKeys.agents("other"),
    ],
  ));
