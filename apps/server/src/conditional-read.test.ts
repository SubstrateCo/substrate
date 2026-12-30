import { success, type ServiceErrorCode } from "@substrate/contracts/result";
import { workspaceCacheHeader } from "@substrate/contracts/workspace-cache";

import { createApp } from "./app";
import type { AuthSession } from "./shared/scope/types";
import { ServiceError } from "./shared/service-result";
import { appFixture, createClientApp, createTestScopes, scopeFixture } from "./test-support";
import { describe, expect, spyOn, test } from "bun:test";
import { createHash } from "node:crypto";

const id = "00000000-0000-4000-8000-000000000001";
const query = `organizationId=org&conversationId=${id}&projectEntityId=${id}&taskEntityId=${id}&threadId=${id}`;
const paths = [
  "/messaging/conversations",
  "/messaging/messages",
  "/messaging/messages/preview",
  "/messaging/messages/thread-preview",
  "/tasks/projects",
  "/tasks/project",
  "/tasks/task",
  "/tasks/task-inspector",
  "/tasks/project-archived",
];
const cacheHeaders = { [workspaceCacheHeader]: "1", Origin: "http://localhost:3000" };
const tag = (body: Uint8Array) => `"${createHash("sha256").update(body).digest("hex")}"`;

function fixture() {
  const deps = appFixture();
  const base = scopeFixture();
  const projectDetail = {
    project: {
      entityId: id,
      organizationId: "org",
      entityType: "project" as const,
      audience: "private" as const,
      name: "Private project",
      description: "",
      image: null,
      taskLabels: [],
      archivedAt: null,
      archivedByActorEntityId: null,
    },
    level: "owner" as const,
    currentActorEntityId: id,
    members: [],
    actors: [],
    tasks: [],
    archivedParents: [],
    archivedCount: 0,
    links: [],
  };
  let taskRead = async () => ({ description: "Private café 🐈" });
  const repositories: typeof base.repositories = {
    ...base.repositories,
    messaging: {
      ...base.repositories.messaging,
      listConversations: async () => [],
      listMessages: async () => [],
      listMessagePreview: async () => [],
      listThreadPreview: async () => [],
    },
    projects: {
      ...base.repositories.projects,
      list: async () => [],
      archivedTasks: async () => ({ items: [], nextCursor: null }),
      getDetail: async () => projectDetail,
      getTaskInspector: async () => projectDetail,
      // SAFETY: conditional-read tests only read `entityId` from project creation.
      create: async () => ({ entityId: id }) as never,
    },
    tasks: {
      ...base.repositories.tasks,
      // SAFETY: /tasks/task reads only `description` from the task record.
      get: async () => (await taskRead()) as never,
      getLocation: async () => ({ projectEntityId: id }),
    },
    // SAFETY: conditional-read tests only reach the stubbed projects/tasks repositories inside transactions.
    transaction: async (run) => ({ result: await run(repositories as never), hints: [] }),
  };
  deps.scopes = createTestScopes({ repositories: { forSession: async () => repositories } });
  return {
    deps,
    repositories,
    setTaskRead: (next: () => Promise<{ description: string }>) => {
      taskRead = next;
    },
  };
}

describe.each(paths)("conditional GET /api/v1%s", (path) => {
  test("unchanged authorized data has a zero-byte body budget, with a strong raw-byte validator", async () => {
    const app = createClientApp(fixture().deps);
    const url = `/api/v1${path}?${query}`;
    const first = await app.request(url, { headers: cacheHeaders });
    const body = new Uint8Array(await first.arrayBuffer());
    expect(first.status).toBe(200);
    expect(body.byteLength).toBeGreaterThan(0);
    expect(first.headers.get("ETag")).toBe(tag(body));
    expect(first.headers.get("Cache-Control")).toBe("private, no-store");

    const unchanged = await app.request(url, {
      headers: { ...cacheHeaders, "If-None-Match": tag(body) },
    });
    expect(unchanged.status).toBe(304);
    expect((await unchanged.arrayBuffer()).byteLength).toBe(0);
    expect(unchanged.headers.get("ETag")).toBe(tag(body));
    expect(unchanged.headers.get("Cache-Control")).toBe("private, no-store");
    expect(unchanged.headers.get("Content-Length")).toBeNull();
    expect(unchanged.headers.get("Content-Encoding")).toBeNull();
    expect(unchanged.headers.get("Access-Control-Allow-Origin")).toBe(cacheHeaders.Origin);
    expect(unchanged.headers.get("Access-Control-Allow-Credentials")).toBe("true");
    expect(unchanged.headers.get("Access-Control-Expose-Headers")).toContain("ETag");
    expect(unchanged.headers.get("X-Content-Type-Options")).toBe("nosniff");
  });

  test.each([undefined, "0", "true"])("does not opt in with header %s", async (optIn) => {
    const app = createClientApp(fixture().deps);
    const headers = new Headers({ "If-None-Match": "*" });
    if (optIn !== undefined) headers.set(workspaceCacheHeader, optIn);
    const response = await app.request(`/api/v1${path}?${query}`, { headers });
    expect(response.status).toBe(200);
    expect(response.headers.get("ETag")).toBeNull();
    expect((await response.arrayBuffer()).byteLength).toBeGreaterThan(0);
  });
});

test("validator generation has a zero-clone and zero-response-read work budget", async () => {
  const app = createClientApp(fixture().deps);
  const clone = spyOn(Response.prototype, "clone");
  const read = spyOn(Response.prototype, "arrayBuffer");
  let response: Response;
  try {
    response = await app.request(`/api/v1/tasks/task?${query}`, { headers: cacheHeaders });
    expect(response.status).toBe(200);
    expect(clone).toHaveBeenCalledTimes(0);
    expect(read).toHaveBeenCalledTimes(0);
  } finally {
    clone.mockRestore();
    read.mockRestore();
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  expect(response.headers.get("ETag")).toBe(tag(bytes));
  expect(JSON.parse(new TextDecoder().decode(bytes))).toEqual(
    success({ description: "Private café 🐈" }),
  );
});

test("changed data returns new bytes and validator; unchanged reads still call the service", async () => {
  const { deps, setTaskRead } = fixture();
  let description = "a".repeat(20_000);
  let reads = 0;
  setTaskRead(async () => {
    reads++;
    return { description };
  });
  const app = createClientApp(deps);
  const url = `/api/v1/tasks/task?${query}`;
  const first = await app.request(url, { headers: cacheHeaders });
  const original = new Uint8Array(await first.arrayBuffer());
  expect(original.byteLength).toBe(20_042);
  const headers = { ...cacheHeaders, "If-None-Match": tag(original) };
  const unchanged = await app.request(url, { headers });
  expect(unchanged.status).toBe(304);
  expect((await unchanged.arrayBuffer()).byteLength).toBe(0);
  expect(reads).toBe(2);
  description = "b".repeat(20_000);
  const changed = await app.request(url, { headers });
  const bytes = new Uint8Array(await changed.arrayBuffer());
  const changedTag = changed.headers.get("ETag");
  expect(changed.status).toBe(200);
  expect(changedTag).toBe(tag(bytes));
  expect(changedTag).not.toBe(tag(original));
  expect(JSON.parse(new TextDecoder().decode(bytes))).toEqual(success({ description }));
});

test.each(["list", "weak", "wildcard"] as const)(
  "accepts HTTP If-None-Match %s matching",
  async (kind) => {
    const app = createClientApp(fixture().deps);
    const url = `/api/v1/tasks/task?${query}`;
    const first = await app.request(url, { headers: cacheHeaders });
    const etag = first.headers.get("ETag");
    const matches = { list: `"other", ${etag}`, weak: `W/${etag}`, wildcard: "*" };
    const match = matches[kind];
    const response = await app.request(url, {
      headers: { ...cacheHeaders, "If-None-Match": match },
    });
    expect(response.status).toBe(304);
    expect(await response.text()).toBe("");
  },
);

test("hashes uncompressed JSON and leaves successful compression intact", async () => {
  const { deps, setTaskRead } = fixture();
  setTaskRead(async () => ({ description: "é".repeat(10_000) }));
  const app = createClientApp(deps);
  const url = `/api/v1/tasks/task?${query}`;
  const response = await app.request(url, {
    headers: { ...cacheHeaders, "Accept-Encoding": "gzip" },
  });
  expect(response.headers.get("Content-Encoding")).toBe("gzip");
  const raw = new Uint8Array(
    await new Response(response.body!.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer(),
  );
  expect(response.headers.get("ETag")).toBe(tag(raw));
  const unchanged = await app.request(url, {
    headers: { ...cacheHeaders, "Accept-Encoding": "gzip", "If-None-Match": tag(raw) },
  });
  expect(unchanged.status).toBe(304);
  expect(unchanged.headers.get("Content-Encoding")).toBeNull();
  expect((await unchanged.arrayBuffer()).byteLength).toBe(0);
});

test("rechecks authentication and workspace admission before using a validator", async () => {
  const { deps, repositories } = fixture();
  let session: AuthSession | null = scopeFixture().session;
  let allowed = true;
  deps.scopes = createTestScopes({
    api: {
      getSession: async () => session,
      getActiveMemberRole: async () => ({ role: "owner" }),
    },
    repositories: {
      forSession: async () => {
        if (!allowed) throw new ServiceError("FORBIDDEN", "Membership revoked.");
        return repositories;
      },
    },
  });
  const app = createClientApp(deps);
  const url = `/api/v1/tasks/task?${query}`;
  const first = await app.request(url, { headers: cacheHeaders });
  const headers = { ...cacheHeaders, "If-None-Match": first.headers.get("ETag")! };
  session = null;
  const signedOut = await app.request(url, { headers });
  expect(signedOut.status).toBe(401);
  expect(signedOut.headers.get("ETag")).toBeNull();
  expect(await signedOut.json()).toMatchObject({ success: false });
  const originalSession = scopeFixture().session;
  session = {
    ...originalSession,
    session: { ...originalSession.session, activeOrganizationId: "other" },
  };
  const changedWorkspace = await app.request(url, { headers });
  expect(changedWorkspace.status).toBe(403);
  expect(changedWorkspace.headers.get("ETag")).toBeNull();
  expect(await changedWorkspace.json()).toMatchObject({
    success: false,
    error: { code: "WORKSPACE_CHANGED" },
  });
  session = scopeFixture().session;
  allowed = false;
  const denied = await app.request(url, { headers });
  expect(denied.status).toBe(403);
  expect(denied.headers.get("ETag")).toBeNull();
  expect(await denied.json()).toMatchObject({ success: false });
});

test.each<ServiceErrorCode>([
  "FORBIDDEN",
  "NOT_FOUND",
  "WORKSPACE_CHANGED",
  "RATE_LIMITED",
  "INTERNAL_ERROR",
])("resource denial or error %s is never replaced with 304", async (code) => {
  const { deps, setTaskRead } = fixture();
  const app = createClientApp(deps);
  const url = `/api/v1/tasks/task?${query}`;
  const first = await app.request(url, { headers: cacheHeaders });
  setTaskRead(async () => {
    throw new ServiceError(
      code,
      "Read denied.",
      undefined,
      code === "RATE_LIMITED" ? 3 : undefined,
    );
  });
  const denied = await app.request(url, {
    headers: { ...cacheHeaders, "If-None-Match": first.headers.get("ETag")! },
  });
  expect(denied.status).not.toBe(200);
  expect(denied.status).not.toBe(304);
  expect(denied.headers.get("ETag")).toBeNull();
  expect(await denied.json()).toMatchObject({ success: false, error: { code } });
  if (code === "RATE_LIMITED") expect(denied.headers.get("Retry-After")).toBe("3");
});

test("compatibility and input validation cannot become 304", async () => {
  const { deps } = fixture();
  const incompatible = await createApp(deps).request(`/api/v1/tasks/task?${query}`, {
    headers: { ...cacheHeaders, "If-None-Match": "*" },
  });
  expect(incompatible.status).toBe(409);
  expect(incompatible.headers.get("ETag")).toBeNull();
  const invalid = await createClientApp(deps).request("/api/v1/tasks/task?taskEntityId=invalid", {
    headers: { ...cacheHeaders, "If-None-Match": "*" },
  });
  expect(invalid.status).toBe(400);
  expect(invalid.headers.get("ETag")).toBeNull();
});

test("mutations and neighboring GET routes do not use conditional reads", async () => {
  const { deps } = fixture();
  const app = createClientApp(deps);
  const headers = { ...cacheHeaders, "If-None-Match": "*", "Content-Type": "application/json" };
  const mutation = await app.request("/api/v1/tasks/mutations", {
    method: "POST",
    headers,
    body: JSON.stringify({ action: "createProject", organizationId: "org", name: "New project" }),
  });
  expect(mutation.status).toBe(200);
  expect(mutation.headers.get("ETag")).toBeNull();
  expect(await mutation.json()).toEqual(success({ id }));
  const location = await app.request(`/api/v1/tasks/task-location?${query}`, { headers });
  expect(location.status).toBe(200);
  expect(location.headers.get("ETag")).toBeNull();
  expect(await location.json()).toEqual(success({ projectEntityId: id }));
  const head = await app.request(`/api/v1/tasks/task?${query}`, { method: "HEAD", headers });
  expect(head.status).toBe(200);
  expect(head.headers.get("ETag")).toBeNull();
});

test("CORS preflight permits cache request headers and exposes validators", async () => {
  const response = await createClientApp(fixture().deps).request("/api/v1/tasks/task", {
    method: "OPTIONS",
    headers: {
      Origin: cacheHeaders.Origin,
      "Access-Control-Request-Method": "GET",
      "Access-Control-Request-Headers": "x-substrate-cache,if-none-match",
    },
  });
  expect(response.status).toBe(204);
  expect(response.headers.get("Access-Control-Allow-Headers")).toBe(
    "x-substrate-cache,if-none-match",
  );
  expect(response.headers.get("Access-Control-Allow-Origin")).toBe(cacheHeaders.Origin);
});
