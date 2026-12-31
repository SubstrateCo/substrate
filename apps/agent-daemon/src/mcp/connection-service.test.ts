import { AgentWorkStore, oauthStateKey } from "@substrate/client-storage/agent-work";
import { defaultExecutionLimits, type HarnessCatalog } from "@substrate/contracts/agents";
import {
  maxHarnessMcpServers,
  mcpCatalog,
  mcpCatalogEntry,
  oauthClientSecretKey,
} from "@substrate/contracts/harness-runtime";

import type { ProbeResult, ProbeTarget } from "./connection-probe.ts";
import { createMcpConnectionService } from "./connection-service.ts";
import type { SecretCipher } from "./vault.ts";
import type { FetchLike } from "@modelcontextprotocol/sdk/shared/transport.js";
import { afterEach, beforeEach, expect, jest, test } from "bun:test";
import { rejects } from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setImmediate } from "node:timers/promises";

/** Reversible, and never equal to the plaintext. */
const cipher = {
  encrypt: (plaintext) => `sealed:${Buffer.from(plaintext).toString("base64")}`,
  decrypt: (ciphertext) => Buffer.from(ciphertext.slice("sealed:".length), "base64").toString(),
} satisfies SecretCipher;

let root: string;
let store: AgentWorkStore;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "mcp-service-"));
  store = await AgentWorkStore.open(join(root, "agent-work.sqlite"));
});
afterEach(async () => {
  store.close();
  await rm(root, { recursive: true, force: true });
});

const agent = (id: string): HarnessCatalog["agents"][number] => ({
  kind: "harness",
  id,
  name: id,
  instructions: "",
  harness: "opencode",
  enabled: true,
  disabledApps: [],
  substrateGuide: true,
  isDefault: false,
  maxConcurrentTurns: 3,
  executionLimits: defaultExecutionLimits,
  avatar: "100000",
  organizationId: "org-1",
});
const home = (agentId: string, current: boolean): HarnessCatalog["runSettings"][number] => ({
  agentId,
  homeDevice: {
    id: "device-1",
    name: "Desktop",
    online: true,
    current,
    backgroundPaused: false,
    oneTaskAtATime: false,
  },
  proactiveEnabled: true,
});
/** agent-1 runs on this desktop; agent-2 runs on another one. */
const catalog: HarnessCatalog = {
  agents: [agent("agent-1"), agent("agent-2")],
  organizations: [],
  runSettings: [home("agent-1", true), home("agent-2", false)],
};

const pngIcon = `data:image/png;base64,${Buffer.from("png-bytes").toString("base64")}`;

const connected: ProbeResult = {
  test: { status: "connected", tools: [{ name: "search" }] },
  icons: [
    { src: "https://cdn.example/dark.png", theme: "dark" },
    { src: pngIcon, mimeType: "image/png", sizes: ["64x64"] },
  ],
};

function service(
  probes: ProbeTarget[] = [],
  result: ProbeResult = connected,
  fetch?: FetchLike,
  overrides: Partial<Parameters<typeof createMcpConnectionService>[0]> = {},
) {
  return createMcpConnectionService({
    organization: async () => ({ organizationId: "org-1", catalog: async () => catalog }),
    store: async (organizationId) => {
      if (organizationId !== "org-1") throw new Error("Agent work is unavailable.");
      return store.mcpConnections;
    },
    cipher,
    openBrowser: () => {},
    now: () => 5_000,
    fetch,
    probe: async (target) => {
      probes.push(target);
      return result;
    },
    ...overrides,
  });
}

async function currentCredentials(mcp: ReturnType<typeof service>, connectionId: string) {
  const row = await store.mcpConnections.get("org-1", connectionId);
  return mcp.credentials({ organizationId: "org-1", connectionId, revision: row!.updatedAt });
}

const custom = {
  name: "Docs",
  transport: "http",
  url: "https://docs.example/mcp",
  auth: { type: "none" },
};

test("a plain header cannot shadow a secret header when saving a connection", async () => {
  const mcp = service();
  await rejects(
    mcp.save({
      connection: { ...custom, headers: { "X-Test": "plain" }, secretHeaders: ["x-test"] },
      secrets: { "x-test": "private" },
    }),
    /Use each name once/,
  );
  expect(await mcp.list()).toEqual([]);
});

test("an unreadable local OAuth vault entry does not hide other connections", async () => {
  await store.mcpConnections.save(
    "org-1",
    {
      ...custom,
      id: "docs",
      transport: "http",
      auth: { type: "none" },
    },
    1,
  );
  await store.mcpConnections.save(
    "org-1",
    {
      ...custom,
      id: "oauth",
      transport: "http",
      name: "OAuth",
      auth: { type: "oauth" },
    },
    2,
  );
  await store.mcpConnections.setOAuthState("org-1", "oauth", "unreadable", 2);
  const mcp = service([], connected, undefined, {
    cipher: {
      encrypt: (plaintext) => cipher.encrypt(plaintext),
      decrypt: () => {
        throw new Error("private vault data");
      },
    },
  });
  expect(
    (await mcp.list()).map(({ connection, signIn }) => ({ id: connection.id, signIn })),
  ).toEqual([
    { id: "docs", signIn: "not-required" },
    { id: "oauth", signIn: "signed-out" },
  ]);
});

test("unreadable saved local credentials never start an uncredentialed connection", async () => {
  await store.mcpConnections.save(
    "org-1",
    {
      ...custom,
      id: "docs",
      transport: "http",
      auth: { type: "none" },
      secretHeaders: ["Authorization"],
    },
    1,
    { Authorization: "unreadable" },
  );
  const probes: ProbeTarget[] = [];
  const mcp = service(probes, connected, undefined, {
    cipher: {
      encrypt: (plaintext) => cipher.encrypt(plaintext),
      decrypt: () => {
        throw new Error("vault unavailable");
      },
    },
  });
  await rejects(currentCredentials(mcp, "docs"), /vault unavailable/);
  expect((await mcp.test({ id: "docs" })).status).toBe("failed");
  expect(probes).toEqual([]);
});

test("Connect follows the HTTP challenge and leaves OAuth sign-in to the owner", async () => {
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      const { origin, pathname } = new URL(request.url);
      if (pathname === "/auth/resource")
        return Response.json({
          resource: `${origin}/mcp`,
          authorization_servers: ["https://accounts.example"],
        });
      if (pathname !== "/mcp") return new Response(null, { status: 404 });
      return new Response(null, {
        status: 401,
        headers: {
          "WWW-Authenticate": `Bearer resource_metadata="${origin}/auth/resource", scope="docs.read"`,
        },
      });
    },
  });
  const mcp = createMcpConnectionService({
    organization: async () => ({ organizationId: "org-1", catalog: async () => catalog }),
    store: async () => store.mcpConnections,
    cipher,
    openBrowser: () => {
      throw new Error("Unexpected sign-in");
    },
  });
  const connection = { ...custom, url: new URL("/mcp", server.url).href };
  try {
    expect(await mcp.save({ connection, discoverAuth: true, agentId: "agent-1" })).toMatchObject({
      signInRequired: true,
    });
    expect(await mcp.list()).toMatchObject([
      {
        connection: { auth: { type: "oauth", scopes: ["docs.read"] } },
        signIn: "signed-out",
        agentIds: ["agent-1"],
      },
    ]);
  } finally {
    await server.stop(true);
  }
});

test("a bare Bearer challenge uses OAuth when the well-known resource identifies its issuer", async () => {
  const mcp = service(
    [],
    {
      test: { status: "sign-in-required", message: "Unauthorized" },
      challenge: { scheme: "bearer" },
      icons: [],
    },
    async (url) =>
      String(url) === "https://docs.example/.well-known/oauth-protected-resource/mcp"
        ? Response.json({ resource: custom.url, authorization_servers: ["https://auth.example"] })
        : new Response(null, { status: 404 }),
  );
  expect(await mcp.save({ connection: custom, discoverAuth: true })).toMatchObject({
    signInRequired: true,
  });
});

test("a known endpoint can request its API key without asking the owner to name the header", async () => {
  const connection = { ...custom, url: "https://mcp.exa.ai/mcp" };
  const mcp = service(
    [],
    {
      test: { status: "sign-in-required", message: "Unauthorized" },
      challenge: {},
      icons: [],
    },
    async () => new Response(null, { status: 404 }),
  );
  expect(await mcp.save({ connection, discoverAuth: true })).toEqual({
    credentialsRequired: "catalog",
  });
  const probes: ProbeTarget[] = [];
  const verified = service(probes);
  await verified.save({
    connection: { ...connection, secretHeaders: ["x-api-key"] },
    discoverAuth: true,
    secrets: { "x-api-key": "private-key" },
  });
  expect(probes).toEqual([
    { transport: "http", url: connection.url, headers: { "x-api-key": "private-key" } },
  ]);
  expect(JSON.stringify(await verified.list())).not.toContain("private-key");
});

for (const scheme of ["basic", "bearer"] as const) {
  test(`Connect asks for ${scheme} credentials and rejects invalid values before saving`, async () => {
    const mcp = service(
      [],
      {
        test: { status: "sign-in-required", message: "Unauthorized" },
        challenge: { scheme },
        icons: [],
      },
      async () => new Response(null, { status: 404 }),
    );
    expect(await mcp.save({ connection: custom, discoverAuth: true })).toEqual({
      credentialsRequired: scheme,
    });
    await rejects(
      mcp.save({
        connection: { ...custom, secretHeaders: ["Authorization"] },
        secrets: { Authorization: `${scheme} invalid` },
        discoverAuth: true,
      }),
      /rejected/,
    );
    expect(await mcp.list()).toEqual([]);
  });
}

test("an unrecognized challenge leaves setup open for manual credentials without adding the server", async () => {
  const mcp = service(
    [],
    {
      test: { status: "sign-in-required", message: "Unauthorized" },
      challenge: {},
      icons: [],
    },
    async () => new Response(null, { status: 404 }),
  );
  await rejects(mcp.save({ connection: custom, discoverAuth: true }), /Advanced settings/);
  expect(await mcp.list()).toEqual([]);
});

async function heldRefresh() {
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const tokenRequests: URLSearchParams[] = [];
  const base = "https://oauth.example";
  const metadata = {
    issuer: base,
    authorization_endpoint: `${base}/authorize`,
    token_endpoint: `${base}/token`,
    response_types_supported: ["code"],
    code_challenge_methods_supported: ["S256"],
  };
  const mcp = service([], connected, async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    if (url.pathname === "/token") {
      tokenRequests.push(new URLSearchParams(await request.text()));
      started.resolve();
      await release.promise;
      return Response.json({
        access_token: "access-2",
        refresh_token: "refresh-2",
        token_type: "Bearer",
        expires_in: 3600,
      });
    }
    throw new Error(`Unexpected OAuth request: ${url}`);
  });
  await mcp.save({
    connection: {
      id: "docs",
      name: "Docs",
      transport: "http",
      url: `${base}/mcp`,
      auth: { type: "oauth", clientId: "app" },
    },
  });
  await store.mcpConnections.setOAuthState(
    "org-1",
    "docs",
    cipher.encrypt(
      JSON.stringify({
        discovery: {
          authorizationServerUrl: base,
          resourceMetadata: { resource: `${base}/mcp`, authorization_servers: [base] },
          authorizationServerMetadata: metadata,
        },
        tokens: {
          access_token: "access-1",
          refresh_token: "refresh-1",
          token_type: "Bearer",
          expires_in: 1,
          obtainedAt: 0,
        },
      }),
    ),
    1,
  );
  return {
    mcp,
    started: started.promise,
    release: release.resolve,
    tokenRequests,
    credentials: () => currentCredentials(mcp, "docs"),
  };
}

for (const cancel of ["cancel", "account reset", "sign out"] as const) {
  test(`${cancel} during stalled discovery releases the listener and never opens a late browser`, async () => {
    const started = Promise.withResolvers<void>();
    const blocked = Promise.withResolvers<void>();
    let closed = 0;
    let opened = 0;
    const mcp = createMcpConnectionService({
      organization: async () => ({ organizationId: "org-1", catalog: async () => catalog }),
      store: async () => store.mcpConnections,
      cipher,
      openBrowser: () => {
        opened++;
      },
      listen: async () => ({
        redirectUri: "http://127.0.0.1:45678/oauth/callback",
        received: new Promise<URLSearchParams>(() => {}),
        close: () => {
          closed++;
        },
      }),
      fetch: async () => {
        started.resolve();
        await blocked.promise;
        return new Response(null, { status: 404 });
      },
    });
    await mcp.save({
      connection: {
        id: "docs",
        name: "Docs",
        transport: "http",
        url: "https://oauth.example/mcp",
        auth: { type: "oauth", clientId: "app" },
      },
    });
    const pending = mcp.signIn({ id: "docs" }).catch((error: Error) => error.message);
    await started.promise;
    if (cancel === "cancel") await mcp.cancelSignIn({ id: "docs" });
    else if (cancel === "account reset") await mcp.reset();
    else await mcp.signOut({ id: "docs" });
    await setImmediate();
    const closedAtCancel = closed;
    blocked.resolve();
    const result = await pending;
    expect(closedAtCancel).toBe(1);
    expect(closed).toBe(1);
    expect(result).toBe("Sign-in was cancelled.");
    expect(opened).toBe(0);
    expect(await currentCredentials(mcp, "docs")).toEqual({
      status: "sign-in-required",
    });
  });
}

test("an account reset interrupts a blocked refresh without writing late tokens", async () => {
  const refresh = await heldRefresh();
  const result = refresh.credentials().then(
    () => "ready",
    () => "cancelled",
  );
  await refresh.started;
  await refresh.mcp.reset();
  const settled = await Promise.race([result, setImmediate("waiting")]);
  refresh.release();
  await result;
  await setImmediate();
  expect(settled).toBe("cancelled");
  const secrets = await store.mcpConnections.secrets("org-1", "docs");
  expect(JSON.parse(cipher.decrypt(secrets[oauthStateKey]!)).tokens.access_token).toBe("access-1");
});

test("a provider timeout releases the connection for sign-out before a late token arrives", async () => {
  const refresh = await heldRefresh();
  jest.useFakeTimers();
  try {
    const failed = rejects(refresh.credentials(), /did not respond in time/);
    await refresh.started;
    jest.advanceTimersByTime(30_000);
    await failed;
    await refresh.mcp.signOut({ id: "docs" });
  } finally {
    jest.useRealTimers();
    refresh.release();
  }
  await setImmediate();
  expect(await refresh.credentials()).toEqual({ status: "sign-in-required" });
});

test("sign-out waits for an in-flight refresh and removes its stored tokens", async () => {
  const refresh = await heldRefresh();
  const credentials = refresh.credentials();
  await Promise.race([refresh.started, credentials]);
  const signedOut = refresh.mcp.signOut({ id: "docs" });
  // Let sign-out reach the connection lock while the token response is held.
  await setImmediate();
  refresh.release();
  const [resolved] = await Promise.all([credentials, signedOut]);
  expect(resolved).toMatchObject({ headers: { Authorization: "Bearer access-2" } });
  const secrets = await store.mcpConnections.secrets("org-1", "docs");
  expect(JSON.parse(cipher.decrypt(secrets[oauthStateKey]!)).tokens).toBeUndefined();
  expect(await refresh.credentials()).toEqual({ status: "sign-in-required" });
});

test("concurrent credentials reuse the token saved by an in-flight refresh", async () => {
  const refresh = await heldRefresh();
  const revision = (await store.mcpConnections.get("org-1", "docs"))!.updatedAt;
  const first = refresh.credentials();
  await Promise.race([refresh.started, first]);
  const second = refresh.credentials();
  // Both calls must overlap before the first token response is released.
  await setImmediate();
  refresh.release();
  const credentials = await Promise.all([first, second]);
  expect(credentials).toEqual([
    { status: "ready", headers: { Authorization: "Bearer access-2" }, environment: {} },
    { status: "ready", headers: { Authorization: "Bearer access-2" }, environment: {} },
  ]);
  expect(refresh.tokenRequests.map((request) => request.get("refresh_token"))).toEqual([
    "refresh-1",
  ]);
  const secrets = await store.mcpConnections.secrets("org-1", "docs");
  expect(JSON.parse(cipher.decrypt(secrets[oauthStateKey]!)).tokens).toMatchObject({
    access_token: "access-2",
    refresh_token: "refresh-2",
  });
  expect((await store.mcpConnections.get("org-1", "docs"))!.updatedAt).toBe(revision);
});

test("changing the OAuth client during a refresh does not restore the old client's tokens", async () => {
  const refresh = await heldRefresh();
  const credentials = refresh.credentials();
  await Promise.race([refresh.started, credentials]);
  const saved = refresh.mcp.save({
    connection: {
      id: "docs",
      name: "Docs",
      transport: "http",
      url: "https://oauth.example/mcp",
      auth: { type: "oauth", clientId: "new-app" },
    },
  });
  // Let save overlap the held refresh, including its OAuth state invalidation.
  await setImmediate();
  refresh.release();
  await Promise.all([credentials, saved]);
  const secrets = await store.mcpConnections.secrets("org-1", "docs");
  const state = secrets[oauthStateKey] ? JSON.parse(cipher.decrypt(secrets[oauthStateKey])) : {};
  expect(state.tokens).toBeUndefined();
  expect(await refresh.credentials()).toEqual({ status: "sign-in-required" });
});

test("secret values are stored sealed, listed by name only, and given only to the worker", async () => {
  const mcp = service();
  const saved = await mcp.save({
    connection: {
      name: "GitHub",
      transport: "http",
      url: "https://api.githubcopilot.com/mcp/",
      headers: { "X-MCP-Toolsets": "repos" },
      secretHeaders: ["Authorization"],
    },
    secrets: { Authorization: "Bearer ghp_example" },
    agentId: "agent-1",
  });
  expect(saved).toMatchObject({ id: "github" });
  const sealed = await store.mcpConnections.secrets("org-1", "github");
  expect(JSON.stringify(sealed)).not.toContain("ghp_example");
  const [listed] = await mcp.list();
  expect(listed).toMatchObject({
    storedSecrets: ["Authorization"],
    signIn: "not-required",
    agentIds: ["agent-1"],
  });
  expect(JSON.stringify(listed)).not.toContain("ghp_example");
  expect(await currentCredentials(mcp, "github")).toEqual({
    status: "ready",
    headers: { Authorization: "Bearer ghp_example" },
    environment: {},
  });
  await rejects(
    mcp.credentials({ organizationId: "org-2", connectionId: "github", revision: 5000 }),
  );
});

test("a new connection gets a free ID from its name, and only home agents can use it", async () => {
  const mcp = service();
  const stdio = { name: "Files", transport: "stdio", command: "files-mcp" } as const;
  await mcp.save({ connection: stdio });
  const second = await mcp.save({ connection: stdio });
  const third = await mcp.save({ connection: stdio });
  expect([second.id, third.id]).toEqual(["files-2", "files-3"]);
  expect(await mcp.save({ connection: { ...stdio, name: "Substrate!" } })).toEqual({
    id: "substrate-2",
  });
  await rejects(mcp.save({ connection: stdio, agentId: "agent-2" }), { name: "AgentNotHomedHere" });
  await rejects(mcp.setAgent({ agentId: "agent-2", connectionId: "files", enabled: true }));
  await mcp.setAgent({ agentId: "agent-1", connectionId: "files", enabled: true });
  expect((await store.mcpConnections.forAgent("org-1", "agent-1")).map((s) => s.id)).toEqual([
    "files",
  ]);
});

test("concurrent creates with the same normalized name keep both connections", async () => {
  const mcp = service();
  const [first, second] = await Promise.all([
    mcp.save({ connection: { name: "Files", transport: "stdio", command: "first" } }),
    mcp.save({ connection: { name: "FILES", transport: "stdio", command: "second" } }),
  ]);
  expect(new Set([first.id, second.id])).toEqual(new Set(["files", "files-2"]));
  const saved = await mcp.list();
  expect(saved.find(({ connection }) => connection.id === first.id)?.connection).toMatchObject({
    command: "first",
  });
  expect(saved.find(({ connection }) => connection.id === second.id)?.connection).toMatchObject({
    command: "second",
  });
});

test("save and attach rolls back at the agent limit and a retry commits once", async () => {
  const changes: string[] = [];
  const mcp = service([], connected, undefined, {
    onChange: async ({ connectionId }) => {
      changes.push(connectionId);
    },
  });
  const agentId = "agent-1";
  const connection = { name: "Files", transport: "stdio", command: "files" } as const;
  for (let i = 0; i < maxHarnessMcpServers; i++)
    await mcp.save({ connection: { ...connection, id: `existing-${i}` }, agentId });
  changes.length = 0;
  await rejects(mcp.save({ connection, agentId }), /An agent can use at most/);
  expect(changes).toEqual([]);
  expect(await store.mcpConnections.get("org-1", "files")).toBeUndefined();
  await mcp.setAgent({ agentId, connectionId: "existing-0", enabled: false });
  changes.length = 0;
  expect(await mcp.save({ connection, agentId })).toEqual({ id: "files" });
  expect(changes).toEqual(["files"]);
  const saved = await mcp.list();
  expect(saved).toHaveLength(maxHarnessMcpServers + 1);
  expect(saved.find((entry) => entry.connection.id === "files")?.agentIds).toEqual([agentId]);
});

test("a secret left out of a save is kept, and null deletes it", async () => {
  const mcp = service();
  const connection = {
    id: "tools",
    name: "Tools",
    transport: "stdio",
    command: "tools",
    secretEnvironment: ["TOOLS_KEY"],
  } as const;
  await mcp.save({ connection, secrets: { TOOLS_KEY: "first" } });
  await mcp.save({ connection: { ...connection, name: "Renamed" } });
  const environment = async () => {
    const result = await currentCredentials(mcp, "tools");
    return result.status === "ready" ? result.environment : undefined;
  };
  expect(await environment()).toEqual({ TOOLS_KEY: "first" });
  await mcp.save({ connection, secrets: { TOOLS_KEY: null } });
  expect(await environment()).toEqual({});
});

test("a connection moved to another origin never sends the old origin's secrets", async () => {
  const probes: ProbeTarget[] = [];
  const mcp = service(probes);
  const connection = {
    id: "docs",
    name: "Docs",
    transport: "http",
    url: "https://mcp.example.com/mcp",
    secretHeaders: ["Authorization"],
  } as const;
  await mcp.save({ connection, secrets: { Authorization: "Bearer old" } });
  const sentHeaders = () => probes.map((probe) => probe.transport !== "stdio" && probe.headers);

  probes.length = 0;
  await mcp.save({ connection: { ...connection, url: "https://mcp.example.com/v2/mcp" } });
  expect(sentHeaders()).toEqual([{ Authorization: "Bearer old" }]);

  probes.length = 0;
  await mcp.save({ connection: { ...connection, url: "https://mcp.example.com:8443/mcp" } });
  expect(sentHeaders()).toEqual([{}]);
  expect(await store.mcpConnections.secrets("org-1", "docs")).toEqual({});

  probes.length = 0;
  await mcp.save({
    connection: { ...connection, url: "https://other.example/mcp" },
    secrets: { Authorization: "Bearer new" },
  });
  expect(sentHeaders()).toEqual([{ Authorization: "Bearer new" }]);
});

test("an OAuth client secret stays with its origin", async () => {
  const mcp = service();
  const connection = {
    id: "docs",
    name: "Docs",
    transport: "http",
    url: "https://mcp.example.com/mcp",
    auth: { type: "oauth", clientId: "app" },
  } as const;
  await mcp.save({ connection, secrets: { [oauthClientSecretKey]: "client-secret" } });
  await mcp.save({ connection: { ...connection, url: "https://other.example/mcp" } });
  expect(await store.mcpConnections.secrets("org-1", "docs")).toEqual({});
});

test("changing an OAuth connection's server or client ends its sign-in", async () => {
  const mcp = service();
  const connection = {
    id: "linear",
    name: "Linear",
    transport: "http",
    url: "https://mcp.linear.app/mcp",
    auth: { type: "oauth", clientId: "app" },
  } as const;
  await mcp.save({ connection, secrets: { [oauthClientSecretKey]: "client-secret" } });
  const signedIn = {
    client: { client_id: "registered-app" },
    tokens: { access_token: "token", token_type: "Bearer", obtainedAt: 5_000 },
  };
  await store.mcpConnections.setOAuthState(
    "org-1",
    "linear",
    cipher.encrypt(JSON.stringify(signedIn)),
    1,
  );
  expect((await mcp.list())[0]?.signIn).toBe("signed-in");
  expect(await currentCredentials(mcp, "linear")).toMatchObject({
    headers: { Authorization: "Bearer token" },
  });
  await mcp.save({ connection: { ...connection, name: "Linear (work)" } });
  expect((await mcp.list())[0]?.signIn).toBe("signed-in");
  await mcp.save({ connection: { ...connection, url: "https://mcp.linear.app/mcp/readonly" } });
  expect((await mcp.list())[0]?.signIn).toBe("signed-out");
  expect(Object.keys(await store.mcpConnections.secrets("org-1", "linear"))).toEqual([
    oauthClientSecretKey,
  ]);
  expect(await currentCredentials(mcp, "linear")).toEqual({
    status: "sign-in-required",
  });
  expect(await mcp.test({ id: "linear" })).toMatchObject({ status: "sign-in-required" });
  await store.mcpConnections.setOAuthState(
    "org-1",
    "linear",
    cipher.encrypt(JSON.stringify(signedIn)),
    2,
  );
  await mcp.signOut({ id: "linear" });
  expect((await mcp.list())[0]?.signIn).toBe("signed-out");
  expect(Object.keys(await store.mcpConnections.secrets("org-1", "linear"))).toContain(
    oauthStateKey,
  );
  const secrets = await store.mcpConnections.secrets("org-1", "linear");
  expect(JSON.parse(cipher.decrypt(secrets[oauthStateKey]!))).toEqual({
    client: signedIn.client,
  });
});

test("changing only the OAuth client ends the old client's sign-in", async () => {
  const mcp = service();
  const connection = {
    id: "docs",
    name: "Docs",
    transport: "http",
    url: "https://docs.example/mcp",
    auth: { type: "oauth", clientId: "old-client" },
  } as const;
  await mcp.save({ connection });
  await store.mcpConnections.setOAuthState(
    "org-1",
    "docs",
    cipher.encrypt(
      JSON.stringify({
        tokens: { access_token: "token", token_type: "Bearer", obtainedAt: 5_000 },
      }),
    ),
    1,
  );
  expect((await mcp.list())[0]?.signIn).toBe("signed-in");
  await mcp.save({
    connection: { ...connection, auth: { type: "oauth", clientId: "new-client" } },
  });
  expect((await mcp.list())[0]?.signIn).toBe("signed-out");
  expect(await currentCredentials(mcp, "docs")).toEqual({
    status: "sign-in-required",
  });
});

test("signing out changes the harness revision, not just the saved token", async () => {
  const changes: unknown[] = [];
  const mcp = service([], connected, undefined, {
    onChange: async (scope) => {
      changes.push(scope);
    },
  });
  await mcp.save({
    connection: { ...custom, id: "docs", auth: { type: "oauth" } },
    agentId: "agent-1",
  });
  await store.mcpConnections.setOAuthState(
    "org-1",
    "docs",
    cipher.encrypt(
      JSON.stringify({
        tokens: { access_token: "old-token", token_type: "Bearer", obtainedAt: 5_000 },
      }),
    ),
    5_000,
  );
  const before = (await store.mcpConnections.forAgent("org-1", "agent-1"))[0]!;
  changes.length = 0;
  await mcp.signOut({ id: "docs" });
  const after = (await store.mcpConnections.forAgent("org-1", "agent-1"))[0]!;
  expect(after.revision).toBeGreaterThan(before.revision!);
  expect(await currentCredentials(mcp, "docs")).toEqual({
    status: "sign-in-required",
  });
  expect(changes).toEqual([{ organizationId: "org-1", connectionId: "docs" }]);
});

test("browser sign-in resets the connection revision and publishes the replacement grant", async () => {
  const callback = Promise.withResolvers<URLSearchParams>();
  const changes: unknown[] = [];
  const base = "https://oauth.example";
  const mcp = service(
    [],
    connected,
    async (url) => {
      if (String(url) === `${base}/token`)
        return Response.json({ access_token: "new-grant", token_type: "Bearer" });
      return new Response(null, { status: 404 });
    },
    {
      listen: async () => ({
        redirectUri: "http://127.0.0.1:45678/oauth/callback",
        received: callback.promise,
        close() {},
      }),
      openBrowser: (url) => {
        callback.resolve(
          new URLSearchParams({
            code: "approved",
            state: new URL(url).searchParams.get("state")!,
          }),
        );
      },
      onChange: async (scope) => {
        changes.push(scope);
      },
    },
  );
  await mcp.save({
    connection: {
      ...custom,
      id: "docs",
      url: `${base}/mcp`,
      auth: { type: "oauth", clientId: "app" },
    },
  });
  await store.mcpConnections.setOAuthState(
    "org-1",
    "docs",
    cipher.encrypt(
      JSON.stringify({
        discovery: {
          authorizationServerUrl: base,
          resourceMetadata: { resource: `${base}/mcp`, authorization_servers: [base] },
          authorizationServerMetadata: {
            issuer: base,
            authorization_endpoint: `${base}/authorize`,
            token_endpoint: `${base}/token`,
            response_types_supported: ["code"],
            code_challenge_methods_supported: ["S256"],
          },
        },
      }),
    ),
    5_000,
  );
  const before = (await store.mcpConnections.get("org-1", "docs"))!.updatedAt;
  changes.length = 0;
  await mcp.signIn({ id: "docs" });
  expect((await store.mcpConnections.get("org-1", "docs"))!.updatedAt).toBeGreaterThan(before);
  expect(changes).toEqual([{ organizationId: "org-1", connectionId: "docs" }]);
  expect(await currentCredentials(mcp, "docs")).toMatchObject({
    headers: { Authorization: "Bearer new-grant" },
  });
});

test("save, detach and delete invalidate live connections in their own scope", async () => {
  const changes: unknown[] = [];
  const mcp = service([], connected, undefined, {
    onChange: async (scope) => {
      changes.push(scope);
    },
  });
  await mcp.save({
    connection: { ...custom, id: "docs", secretHeaders: ["Authorization"] },
    secrets: { Authorization: "Bearer first" },
    agentId: "agent-1",
  });
  changes.length = 0;
  await mcp.save({
    connection: { ...custom, id: "docs", secretHeaders: ["Authorization"] },
    secrets: { Authorization: "Bearer replacement" },
  });
  expect(await currentCredentials(mcp, "docs")).toMatchObject({
    headers: { Authorization: "Bearer replacement" },
  });
  await mcp.setAgent({ agentId: "agent-1", connectionId: "docs", enabled: false });
  await mcp.delete({ id: "docs" });
  expect(changes).toEqual([
    { organizationId: "org-1", connectionId: "docs" },
    { organizationId: "org-1", connectionId: "docs", agentId: "agent-1" },
    { organizationId: "org-1", connectionId: "docs" },
  ]);
});

test("expanding OAuth scopes does not reuse the previous grant", async () => {
  const mcp = service();
  const connection = {
    ...custom,
    id: "docs",
    auth: { type: "oauth" as const, scopes: ["read"] },
  };
  await mcp.save({ connection });
  await store.mcpConnections.setOAuthState(
    "org-1",
    "docs",
    cipher.encrypt(
      JSON.stringify({
        tokens: { access_token: "read-only", token_type: "Bearer", obtainedAt: 5_000 },
      }),
    ),
    5_000,
  );
  await mcp.save({
    connection: { ...connection, auth: { type: "oauth", scopes: ["read", "write"] } },
  });
  expect(await currentCredentials(mcp, "docs")).toEqual({
    status: "sign-in-required",
  });
});

test("a connection test sends the plain and secret settings together", async () => {
  const probes: ProbeTarget[] = [];
  const mcp = service(probes);
  await mcp.save({
    connection: {
      id: "tools",
      name: "Tools",
      transport: "stdio",
      command: "tools",
      args: ["--stdio"],
      environment: { LOG: "1" },
      secretEnvironment: ["TOOLS_KEY"],
    },
    secrets: { TOOLS_KEY: "key" },
  });
  expect(await mcp.test({ id: "tools" })).toEqual({
    status: "connected",
    tools: [{ name: "search" }],
  });
  expect(probes).toEqual([
    {
      transport: "stdio",
      command: "tools",
      args: ["--stdio"],
      environment: { LOG: "1", TOOLS_KEY: "key" },
    },
  ]);
});

test("a free-tier connection that hits its rate limit says how to get higher limits", async () => {
  const limited: ProbeResult = {
    test: { status: "failed", message: "Error POSTing to endpoint (HTTP 429): Too Many Requests" },
    icons: [],
  };
  const probes: ProbeTarget[] = [];
  const mcp = service(probes, limited);
  const exa = { name: "Exa", transport: "http", url: "https://mcp.exa.ai/mcp" } as const;
  await mcp.save({ connection: { ...exa, id: "exa", catalogId: "exa" } });
  await mcp.save({ connection: { ...exa, id: "custom" } });
  expect(await mcp.test({ id: "exa" })).toMatchObject({
    status: "failed",
    message: expect.stringContaining("free tier's rate limit"),
  });
  expect(await mcp.test({ id: "custom" })).toEqual(limited.test);
  expect(
    probes.every((probe) => probe.transport !== "stdio" && !Object.keys(probe.headers).length),
  ).toBe(true);
});

test("a server's own light icon is kept after a test, and a local command is not run on save", async () => {
  const probes: ProbeTarget[] = [];
  const mcp = service(probes);
  await mcp.save({
    connection: { id: "files", name: "Files", transport: "stdio", command: "files" },
  });
  expect(probes).toEqual([]);
  expect((await mcp.list())[0]?.icon).toBeNull();
  await mcp.test({ id: "files" });
  expect((await mcp.list())[0]?.icon).toBe(pngIcon);
  await mcp.save({
    connection: { id: "files", name: "Files", transport: "stdio", command: "other" },
  });
  expect((await mcp.list())[0]?.icon).toBeNull();
});

test("missing badges use public favicons without probing servers or forwarding connection secrets", async () => {
  const requests: string[] = [];
  const probes: ProbeTarget[] = [];
  const mcp = service(probes, connected, undefined, {
    fetchIcon: async (url) => {
      requests.push(url);
      return new Response("ico", { headers: { "content-type": "image/vnd.microsoft.icon" } });
    },
  });
  for (const [id, url] of [
    ["yc", "https://api.ycombinator.com/v1/mcp?token=private"],
    ["resend", "https://mcp.resend.com/mcp"],
    ["other", "https://mcp.resend.com.example/path"],
  ] as const) {
    await store.mcpConnections.save(
      "org-1",
      { ...custom, id, url, transport: "http", auth: { type: "none" } },
      5,
    );
    expect(await mcp.favicon({ id, revision: 5 })).toBe("data:image/x-icon;base64,aWNv");
  }
  expect(await mcp.favicon({ id: "yc", revision: 4 })).toBeNull();
  expect(requests).toEqual([
    "https://api.ycombinator.com/favicon.ico",
    "https://resend.com/favicon.ico",
    "https://mcp.resend.com.example/favicon.ico",
  ]);
  expect(probes).toEqual([]);
});

test("catalog logos are downloaded once as data URIs, and a failed one is tried again", async () => {
  const requested: string[] = [];
  let linearUp = false;
  const linearLogo = mcpCatalogEntry("linear")!.logoUrl;
  const mcp = service([], connected, undefined, {
    fetchIcon: async (url) => {
      requested.push(url);
      if (url === linearLogo && !linearUp) return new Response("down", { status: 503 });
      return new Response("png-bytes", { headers: { "content-type": "image/png" } });
    },
  });
  const first = await mcp.catalogLogos();
  expect(first.notion).toBe(pngIcon);
  expect(first.linear).toBeUndefined();
  expect(requested).toHaveLength(mcpCatalog.length);
  linearUp = true;
  const second = await mcp.catalogLogos();
  expect(second.linear).toBe(pngIcon);
  expect(Object.keys(second)).toHaveLength(mcpCatalog.length);
  expect(requested.slice(mcpCatalog.length)).toEqual([linearLogo]);
});

test("a credential request from the previous target cannot read replacement secrets", async () => {
  const mcp = service();
  const connection = { ...custom, id: "docs", secretHeaders: ["Authorization"] };
  await mcp.save({ connection, secrets: { Authorization: "first" } });
  const [before] = await mcp.list();
  await mcp.save({
    connection: { ...connection, url: "https://other.example/mcp" },
    secrets: { Authorization: "second" },
  });
  const [after] = await mcp.list();
  const request = { organizationId: "org-1", connectionId: "docs", revision: before!.updatedAt };
  await rejects(mcp.credentials(request), /changed/);
  expect(await mcp.credentials({ ...request, revision: after!.updatedAt })).toMatchObject({
    headers: { Authorization: "second" },
  });
});

test("a delayed icon cannot overwrite a replacement connection", async () => {
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<ProbeResult>();
  const mcp = service([], connected, undefined, {
    probe: async (target) => {
      if (target.transport === "http" && target.url === custom.url) {
        started.resolve();
        return release.promise;
      }
      return { ...connected, icons: [] };
    },
  });
  const connection = { ...custom, id: "docs" };
  const saving = mcp.save({ connection });
  await started.promise;
  await mcp.save({ connection: { ...connection, url: "https://other.example/mcp" } });
  release.resolve(connected);
  await saving;
  expect((await mcp.list())[0]?.icon).toBeNull();
});

test("the icon deadline includes waiting for secrets", async () => {
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const probes: ProbeTarget[] = [];
  const mcp = service(probes, connected, undefined, {
    store: async () => ({
      ...store.mcpConnections,
      secrets: async () => {
        started.resolve();
        await release.promise;
        return {};
      },
    }),
  });
  jest.useFakeTimers();
  try {
    const saving = mcp.save({ connection: custom });
    await started.promise;
    jest.advanceTimersByTime(8_000);
    expect(await Promise.race([saving, setImmediate().then(() => null)])).toEqual({ id: "docs" });
    release.resolve();
    await setImmediate();
    expect(probes).toEqual([]);
  } finally {
    release.resolve();
    jest.useRealTimers();
    await mcp.reset();
  }
});

test("a remote server is asked for its icon when it is saved", async () => {
  const probes: ProbeTarget[] = [];
  const mcp = service(probes);
  await mcp.save({
    connection: { name: "Docs", transport: "http", url: "https://docs.example/mcp" },
  });
  expect(probes).toHaveLength(1);
  expect((await mcp.list())[0]?.icon).toBe(pngIcon);
});

test("a remote server's icon can come from its provider's CDN", async () => {
  const requested: string[] = [];
  const mcp = service([], connected, undefined, {
    probe: async () => ({
      test: { status: "connected", tools: [] },
      icons: [{ src: "https://cdn.example/icon.png" }],
    }),
    fetchIcon: async (url) => {
      requested.push(url);
      return new Response("png-bytes", { headers: { "content-type": "image/png" } });
    },
  });
  await mcp.save({
    connection: { name: "Docs", transport: "http", url: "https://docs.example/mcp" },
  });
  expect(requested).toEqual(["https://cdn.example/icon.png"]);
  expect((await mcp.list())[0]?.icon).toBe(pngIcon);
});
