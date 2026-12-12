import type { CacheDomain } from "@substrate/contracts/workspace-cache";

import { createWorkspaceCacheTransport } from "./workspace-cache.ts";
import { choice, expect, host, test, type Choice } from "@anomaly/tear/mbt";
import { createHash } from "node:crypto";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
type Action =
  | { op: "read"; domain: CacheDomain; disk?: boolean }
  | { op: "clear"; domain: CacheDomain }
  | { op: "clear-both" }
  | { op: "reset" }
  | { op: "account" }
  | { op: "edit" }
  | { op: "authorization"; allowed: boolean };
type App = {
  directory: string;
  cache: ReturnType<typeof createWorkspaceCacheTransport>;
  revision: number;
  allowed: boolean;
  authorization: number;
  identity: { account: number };
};

const backend = "https://cache.example.test";
const urls: Record<CacheDomain, string> = {
  projects: `${backend}/api/v1/tasks/project?organizationId=org&projectEntityId=project`,
  messaging: `${backend}/api/v1/messaging/messages?organizationId=org&conversationId=conversation`,
};

function transport(directory: string, identity: App["identity"]) {
  return createWorkspaceCacheTransport({
    directory,
    backend,
    cookie: () => `session=test-account-${identity.account}`,
  });
}

async function act(app: App, action: Action) {
  if (action.op === "edit") {
    app.revision += 1;
    return null;
  }
  if (action.op === "authorization") {
    app.allowed = action.allowed;
    app.authorization += 1;
    return null;
  }
  if (action.op === "clear") {
    const before = await app.cache.stats("org");
    await app.cache.clear("org", action.domain);
    const after = await app.cache.stats("org");
    const other = action.domain === "messaging" ? "projects" : "messaging";
    expect(after[action.domain], "cleared-domain-has-no-stored-bytes").toEqual(0);
    expect(after[other], "clear-preserves-other-domain-bytes").toEqual(before[other]);
    return null;
  }
  if (action.op === "clear-both") {
    await Promise.all([app.cache.clear("org", "messaging"), app.cache.clear("org", "projects")]);
    expect(await app.cache.stats("org"), "both-concurrent-clears-take-effect").toEqual({
      messaging: 0,
      projects: 0,
      available: true,
    });
    return null;
  }
  if (action.op === "reset") {
    await app.cache.reset();
    expect(await readdir(app.directory), "reset-purges-all-account-files").toEqual([]);
    return null;
  }
  if (action.op === "account") {
    app.identity.account++;
    expect(await app.cache.stats("org"), "new-session-never-reads-old-account-bytes").toEqual({
      messaging: 0,
      projects: 0,
      available: true,
    });
    return null;
  }

  const url = urls[action.domain];
  // Two reads make the payload budget observable even in a one-action trial.
  let previous: { body: string; authorization: number } | undefined;
  for (let read = 0; read < 2; read++) {
    const calls: {
      body: string;
      allowed: boolean;
      authorization: number;
      validator: string | null;
      etag: string;
      status: number;
      payloadBytes: number;
    }[] = [];
    const response = await app.cache.fetch(url, {}, async (value, init) => {
      expect(value, "upstream-target-preserved").toEqual(url);
      const data =
        action.domain === "projects"
          ? { tasks: [{ id: "task", title: `revision-${app.revision}` }] }
          : { messages: [{ id: "message", text: `revision-${app.revision}` }] };
      const body = JSON.stringify({ success: true, data });
      const etag = `"${createHash("sha256").update(body).digest("hex")}"`;
      const validator = new Headers(init.headers).get("if-none-match");
      const authorizedStatus = validator === etag ? 304 : 200;
      const status = app.allowed ? authorizedStatus : 403;
      calls.push({
        body,
        allowed: app.allowed,
        authorization: app.authorization,
        validator,
        etag,
        status,
        payloadBytes: status === 200 ? Buffer.byteLength(body) : 0,
      });
      return status === 403
        ? Response.json({ success: false, error: "Access denied" }, { status })
        : new Response(status === 304 ? null : body, {
            status,
            headers: { etag, "content-type": "application/json" },
          });
    });
    expect(calls.length, "every-read-checks-upstream-authorization").toEqual(1);
    const call = calls[0]!;
    if (!call.allowed) {
      expect(response.status, "denial-never-serves-private-cache").toEqual(403);
      expect(await response.json(), "denial-delivers-no-private-data").toEqual({
        success: false,
        error: "Access denied",
      });
      previous = undefined;
      continue;
    }
    expect(response.status, "validated-read-delivers-success").toEqual(200);
    expect(await response.text(), "delivered-data-matches-upstream-revision").toEqual(call.body);
    if (action.disk && read === 0) {
      expect(call.validator, "reopened-disk-sends-exact-validator").toEqual(call.etag);
      expect(call.status, "reopened-disk-receives-not-modified").toEqual(304);
      expect(call.payloadBytes, "reopened-disk-transfers-zero-payload-bytes").toEqual(0);
    }
    if (previous?.body === call.body && previous.authorization === call.authorization) {
      expect(call.validator, "warm-read-sends-exact-validator").toEqual(call.etag);
      expect(call.status, "warm-read-receives-not-modified").toEqual(304);
      expect(call.payloadBytes, "warm-read-transfers-zero-payload-bytes").toEqual(0);
    }
    previous = { body: call.body, authorization: call.authorization };
  }
  return null;
}

const cache = host({
  async open(): Promise<App> {
    const directory = await mkdtemp(join(process.env.TEMP ?? tmpdir(), "workspace-cache-tear-"));
    const identity = { account: 0 };
    const app: App = {
      directory,
      identity,
      cache: transport(directory, identity),
      revision: 0,
      allowed: true,
      authorization: 0,
    };
    try {
      for (const domain of ["projects", "messaging"] as const) {
        await act(app, { op: "read", domain });
      }
      await app.cache.close();
      app.cache = transport(directory, identity);
      for (const domain of ["projects", "messaging"] as const) {
        await act(app, { op: "read", domain, disk: true });
      }
      return app;
    } catch (error) {
      await app.cache.close();
      await rm(directory, { recursive: true, force: true });
      throw error;
    }
  },
  act,
  observe: (app: App) => ({ revision: app.revision, allowed: app.allowed }),
  async close(app: App) {
    try {
      await app.cache.close();
    } finally {
      await rm(app.directory, { recursive: true, force: true });
    }
  },
});

export default test<Action, Record<string, never>, { cache: typeof cache }>({
  id: "workspace-cache-revalidation",
  maxSteps: 10,
  // Keep storage assertions sequential. The revocation model keeps replies
  // pending across lifecycle actions to cover overlapping requests.
  hosts: { cache },
  state: () => ({}),
  choices(): Choice<Action>[] {
    return [
      choice<Action>({ op: "read", domain: "projects" }, 2),
      choice<Action>({ op: "read", domain: "messaging" }, 2),
      choice<Action>({ op: "edit" }),
      choice<Action>({ op: "clear", domain: "projects" }),
      choice<Action>({ op: "clear", domain: "messaging" }),
      choice<Action>({ op: "clear-both" }),
      choice<Action>({ op: "reset" }),
      choice<Action>({ op: "account" }),
      choice<Action>({ op: "authorization", allowed: false }),
      choice<Action>({ op: "authorization", allowed: true }),
    ];
  },
  act(w, action) {
    w.hosts.cache.send(action);
  },
});
