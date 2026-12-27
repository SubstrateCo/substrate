import {
  maxHarnessMcpServers,
  oauthClientSecretKey,
  type McpConnectionInput,
} from "@substrate/contracts/harness-runtime";

import { openLocalDatabase } from "../database.ts";
import { oauthStateKey } from "./mcp-connections.ts";
import { AgentWorkStore } from "./store.ts";
import { openTestStore } from "./test-support.ts";
import { afterEach, beforeEach, expect, test } from "bun:test";
import { sql } from "drizzle-orm";
import { rejects } from "node:assert/strict";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

let fixture: Awaited<ReturnType<typeof openTestStore>>;
beforeEach(async () => {
  fixture = await openTestStore();
});
afterEach(() => fixture.cleanup());

const local: McpConnectionInput = {
  id: "local-tools",
  name: "Local tools",
  transport: "stdio",
  command: "node",
  args: ["tools.mjs"],
  environment: { LOG_LEVEL: "debug" },
  secretEnvironment: ["TOOLS_API_KEY"],
};
const linear: McpConnectionInput = {
  id: "linear",
  name: "Linear",
  catalogId: "linear",
  transport: "http",
  url: "https://mcp.linear.app/mcp",
  auth: { type: "oauth" },
};

test("agents get only the connections they use, in the order they were given", async () => {
  const { store } = fixture;
  await store.mcpConnections.save("org-1", local, 10);
  await store.mcpConnections.save("org-1", linear, 11);
  await store.mcpConnections.setAgent("org-1", "agent-1", "linear", true, 20);
  await store.mcpConnections.setAgent("org-1", "agent-1", "local-tools", true, 21);
  await store.mcpConnections.setAgent("org-1", "agent-2", "linear", true, 22);
  expect(await store.mcpConnections.forAgent("org-1", "agent-1")).toEqual([
    {
      id: "linear",
      name: "Linear",
      transport: "http",
      url: "https://mcp.linear.app/mcp",
      credentials: true,
      revision: 11,
    },
    {
      id: "local-tools",
      name: "Local tools",
      transport: "stdio",
      command: "node",
      args: ["tools.mjs"],
      environment: { LOG_LEVEL: "debug" },
      credentials: true,
      revision: 10,
    },
  ]);
  expect(await store.mcpConnections.forAgent("org-2", "agent-1")).toEqual([]);
  await store.mcpConnections.setAgent("org-1", "agent-1", "linear", false, 23);
  expect((await store.mcpConnections.forAgent("org-1", "agent-1")).map((s) => s.id)).toEqual([
    "local-tools",
  ]);
  const [, shared] = await store.mcpConnections.list("org-1");
  expect(shared!.agentIds).toEqual(["agent-2"]);
});

test("a saved edit gets a new revision, but a token refresh does not", async () => {
  const { store } = fixture;
  await store.mcpConnections.save("org-1", linear, 100);
  await store.mcpConnections.setOAuthState("org-1", "linear", "sealed-tokens", 200);
  expect((await store.mcpConnections.get("org-1", "linear"))?.updatedAt).toBe(100);
  // A clock that went back still produces a later revision.
  await store.mcpConnections.save("org-1", { ...linear, name: "Linear (work)" }, 50);
  expect((await store.mcpConnections.get("org-1", "linear"))?.updatedAt).toBe(101);
  expect(await store.mcpConnections.secrets("org-1", "linear")).toEqual({
    [oauthStateKey]: "sealed-tokens",
  });
});

test("replacing and clearing a secret preserves other organizations' credentials", async () => {
  const { store } = fixture;
  await store.mcpConnections.save("org-1", local, 1, { TOOLS_API_KEY: "first" });
  await store.mcpConnections.save("org-2", local, 1, { TOOLS_API_KEY: "other" });
  await store.mcpConnections.save("org-1", local, 2, { TOOLS_API_KEY: "replacement" });
  expect(await store.mcpConnections.secrets("org-1", local.id)).toEqual({
    TOOLS_API_KEY: "replacement",
  });
  await store.mcpConnections.save("org-1", local, 3, { TOOLS_API_KEY: null });
  expect(await store.mcpConnections.secrets("org-1", local.id)).toEqual({});
  expect(await store.mcpConnections.secrets("org-2", local.id)).toEqual({
    TOOLS_API_KEY: "other",
  });
});

test("secrets the settings no longer name are deleted", async () => {
  const { store } = fixture;
  await store.mcpConnections.save(
    "org-1",
    { ...linear, auth: { type: "oauth", clientId: "client" }, secretHeaders: ["X-Team-Key"] },
    1,
    { [oauthClientSecretKey]: "sealed-secret", "X-Team-Key": "sealed-key" },
  );
  await store.mcpConnections.setOAuthState("org-1", "linear", "sealed-tokens", 2);
  await store.mcpConnections.save("org-1", { ...linear, auth: { type: "none" } }, 3);
  expect(await store.mcpConnections.secrets("org-1", "linear")).toEqual({});
  await rejects(store.mcpConnections.setOAuthState("org-1", "linear", "sealed", 4));
  await rejects(store.mcpConnections.save("org-1", linear, 5, { "X-Other": "sealed" }));
});

test("deleting a connection removes its secrets and its use by agents", async () => {
  const { store } = fixture;
  await store.mcpConnections.save("org-1", local, 1, { TOOLS_API_KEY: "sealed" });
  await store.mcpConnections.setAgent("org-1", "agent-1", "local-tools", true, 2);
  await store.mcpConnections.delete("org-1", "local-tools");
  await store.mcpConnections.save("org-1", local, 3);
  expect(await store.mcpConnections.secrets("org-1", "local-tools")).toEqual({});
  expect(await store.mcpConnections.forAgent("org-1", "agent-1")).toEqual([]);
});

test("credentials in plain settings and the reserved Substrate ID are rejected", async () => {
  const { store } = fixture;
  for (const connection of [
    { ...local, environment: { API_KEY: "value" } },
    { ...local, args: ["--token=abc"] },
    { ...linear, headers: { Authorization: "Bearer abc" } },
    { ...linear, url: "https://user:password@mcp.linear.app/mcp" },
    { ...local, secretEnvironment: ["LOG_LEVEL"] },
    { ...local, id: "substrate" },
    { ...local, id: "Substrate" },
    { ...local, name: " SUBSTRATE " },
    { ...local, name: "Substrate managed" },
  ])
    await rejects(store.mcpConnections.save("org-1", connection, 1));
  expect(await store.mcpConnections.list("org-1")).toEqual([]);
});

test("corrupt, stale and reserved local rows cannot hide healthy connections", async () => {
  const { store, path } = fixture;
  const broken = [
    ["bad-json", "{"],
    ["unsupported", JSON.stringify({ ...local, id: "unsupported", transport: "websocket" })],
    ["stale", JSON.stringify({ ...local, id: "another-id" })],
    ["reserved", JSON.stringify({ ...local, id: "reserved", name: " SUBSTRATE " })],
  ] as const;
  await store.mcpConnections.save("org-1", local, 1);
  await store.mcpConnections.setAgent("org-1", "agent-1", local.id, true, 1);
  for (const [id] of broken) {
    await store.mcpConnections.save("org-1", { ...local, id }, 2);
    await store.mcpConnections.setAgent("org-1", "agent-1", id, true, 2);
  }
  const raw = await openLocalDatabase(path);
  try {
    for (const [id, config] of broken)
      await raw.database.run(sql`UPDATE mcp_connections SET config = ${config}
        WHERE organization_id = 'org-1' AND id = ${id}`);
    expect((await store.mcpConnections.list("org-1")).map((entry) => entry.connection.id)).toEqual([
      local.id,
    ]);
    expect(
      (await store.mcpConnections.forAgent("org-1", "agent-1")).map((entry) => entry.id),
    ).toEqual([local.id]);
    for (const [id] of broken) {
      expect(await store.mcpConnections.get("org-1", id)).toBeUndefined();
      await rejects(store.mcpConnections.setAgent("org-1", "agent-2", id, true, 3));
      await store.mcpConnections.delete("org-1", id);
    }
    expect((await store.mcpConnections.list("org-1")).map((entry) => entry.connection.id)).toEqual([
      local.id,
    ]);
  } finally {
    raw.close();
  }
});

test("an agent uses at most the maximum number of connections", async () => {
  const { store } = fixture;
  for (let index = 0; index <= maxHarnessMcpServers; index++) {
    await store.mcpConnections.save("org-1", { ...linear, id: `server-${index}` }, index);
    const give = store.mcpConnections.setAgent("org-1", "agent-1", `server-${index}`, true, index);
    if (index < maxHarnessMcpServers) await give;
    else await rejects(give);
  }
  await store.mcpConnections.setAgent("org-1", "agent-1", "server-0", true, 100);
  expect(await store.mcpConnections.forAgent("org-1", "agent-1")).toHaveLength(
    maxHarnessMcpServers,
  );
});

test("the upgrade turns each agent's servers into connections that agent uses", async () => {
  const root = await mkdtemp(join(tmpdir(), "mcp-upgrade-"));
  try {
    const migrations = fileURLToPath(new URL("../../migrations/", import.meta.url));
    const before = join(root, "before");
    await cp(migrations, before, { recursive: true });
    const journalPath = join(before, "meta", "_journal.json");
    const journal = JSON.parse(await readFile(journalPath, "utf8"));
    journal.entries = journal.entries.filter((entry: { idx: number }) => entry.idx <= 2);
    await writeFile(journalPath, JSON.stringify(journal));
    const path = join(root, "agent-work.sqlite");
    const old = await openLocalDatabase(path, before);
    try {
      await old.database.run(sql`INSERT INTO agent_mcp_servers
      (organization_id, agent_id, id, name, transport, command, args, environment, url, created_at, updated_at)
      VALUES
      ('org-1', 'agent-1', 'files', 'Files', 'stdio', 'files-mcp', '["--root","."]', '{"LOG":"1"}', NULL, 1, 2),
      ('org-1', 'agent-1', 'docs', 'Docs', 'http', NULL, '[]', '{}', 'https://docs.example/mcp', 3, 4),
      ('org-1', 'agent-2', 'docs', 'Other docs', 'http', NULL, '[]', '{}', 'https://other.example/mcp', 5, 6)`);
    } finally {
      old.close();
    }
    const store = await AgentWorkStore.open(path);
    try {
      expect(await store.mcpConnections.forAgent("org-1", "agent-1")).toEqual([
        {
          id: "files",
          name: "Files",
          transport: "stdio",
          command: "files-mcp",
          args: ["--root", "."],
          environment: { LOG: "1" },
          revision: 2,
        },
        {
          id: "docs-1",
          name: "Docs",
          transport: "http",
          url: "https://docs.example/mcp",
          revision: 4,
        },
      ]);
      expect(await store.mcpConnections.forAgent("org-1", "agent-2")).toEqual([
        {
          id: "docs-2",
          name: "Other docs",
          transport: "http",
          url: "https://other.example/mcp",
          revision: 6,
        },
      ]);
    } finally {
      store.close();
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
