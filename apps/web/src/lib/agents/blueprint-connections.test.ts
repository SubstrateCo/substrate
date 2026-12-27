import { marketplaceExaUrl } from "@substrate/contracts/agents/marketplace";
import type { McpConnectionView } from "@substrate/contracts/harness-runtime";

import { listBlueprintConnections } from "./blueprint-connections";
import { expect, test } from "bun:test";

test("a rejected blueprint probe keeps safe provider context without losing sibling results", async () => {
  const connection = (id: string): McpConnectionView => ({
    connection: {
      id,
      name: id,
      transport: "http",
      url: marketplaceExaUrl,
      headers: { Authorization: "Bearer private-header" },
      secretHeaders: [],
      auth: { type: "none" },
    },
    agentIds: [],
    signIn: "not-required",
    storedSecrets: [],
    icon: null,
    updatedAt: 0,
  });
  const candidates = await listBlueprintConnections(
    { list: async () => [], assign: async () => {} },
    {
      list: async () => [connection("failed"), connection("ready")],
      test: async (id) => {
        if (id === "failed")
          throw new Error("Bearer private-error https://user:password@host/?token=secret");
        return { status: "connected", tools: [{ name: "web_search_exa" }] };
      },
    },
  );
  expect(candidates[0]).toMatchObject({
    id: "failed",
    name: "failed",
    providerId: "exa",
    endpoint: marketplaceExaUrl,
    ready: false,
    tools: [],
    probeError: "Couldn’t check tools. Open Connections, check sign-in and try again.",
  });
  expect(candidates[1]).toMatchObject({ id: "ready", ready: true, tools: ["web_search_exa"] });
  expect(JSON.stringify(candidates)).not.toMatch(
    /private-header|private-error|password|token=secret/,
  );
});
