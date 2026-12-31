import { createDaemonClient } from "@substrate/agent-daemon-client";
import { bundleDaemon } from "@substrate/agent-daemon/build";

import { daemonEntry } from "../src/agents/daemon-entry.ts";
import { afterAll, expect, test } from "bun:test";
import { rejects } from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { isBuiltin } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const directories: string[] = [];
afterAll(() => Promise.all(directories.map((path) => rm(path, { recursive: true, force: true }))));

test("the packaged worker stays under 3 MiB and imports only Node built-ins", async () => {
  const temporary = join(tmpdir(), "opencode");
  await mkdir(temporary, { recursive: true });
  const outdir = await mkdtemp(join(temporary, "desktop-worker-"));
  directories.push(outdir);
  await bundleDaemon(outdir);
  const source = await readFile(join(outdir, "harness-worker-entry.mjs"));
  const imports = new Bun.Transpiler({ loader: "js" }).scanImports(source);
  expect(imports.filter(({ path }) => !isBuiltin(path))).toEqual([]);
  expect(source.byteLength).toBeLessThan(3 * 1024 * 1024);
}, 60_000);

test("the packaged daemon verifies sessions, runs the worker and drops state on sign-out", async () => {
  const temporary = join(tmpdir(), "opencode");
  await mkdir(temporary, { recursive: true });
  const outdir = await mkdtemp(join(temporary, "daemon-"));
  directories.push(outdir);
  await bundleDaemon(outdir);
  const backend = "https://api.example.invalid";
  let organization = "workspace-one";
  const config = {
    backend,
    installationId: crypto.randomUUID(),
    device: { name: "Test", platform: process.platform },
    accountsDirectory: join(outdir, "accounts"),
    cacheDirectory: join(outdir, "cache"),
  };
  const connect = () =>
    createDaemonClient({
      config,
      entry: join(outdir, "agent-daemon.mjs"),
      executable: "node",
      blocked: () => false,
      cipher: {
        encrypt() {
          throw new Error();
        },
        decrypt() {
          throw new Error();
        },
      },
      emit() {},
      async fetchAPI(url) {
        const { pathname } = new URL(url);
        if (pathname === "/api/auth/get-session")
          return organization
            ? Response.json({
                user: { id: "owner", emailVerified: true },
                session: { activeOrganizationId: organization },
              })
            : new Response(null, { status: 401 });
        if (pathname === "/api/auth/organization/get-active-member-role")
          return Response.json({ role: "owner" });
        if (pathname === "/api/v1/agents/list")
          return Response.json({
            success: true,
            data: { agents: [], organizations: [], runSettings: [], serverUrl: backend },
          });
        if (pathname === "/api/v1/organizations/host/apps")
          return Response.json({
            success: true,
            data: { organizationId: organization, enabledApps: ["agents"] },
          });
        if (pathname.endsWith("/host/reconcile"))
          return Response.json({
            success: true,
            data: { turns: [], inputs: [], nextAvailableAt: null },
          });
        if (pathname.endsWith("/requests/answers"))
          return Response.json({ success: true, data: [] });
        return Response.json({ success: true, data: null });
      },
    });
  const client = connect();
  try {
    expect(await client.diagnostics()).toEqual({ status: "inactive" });
    client.start();
    await rejects(client.harness.invoke("execute", {}));
    expect(await client.harness.api.synchronize()).toEqual({
      connected: true,
      organizationId: organization,
    });
    const snapshot = await client.diagnostics();
    if (snapshot.status !== "ok") throw new Error("Missing daemon diagnostics");
    expect(snapshot.workers).toHaveLength(1);
    const worker = snapshot.workers[0]!;
    expect(worker.metrics?.pid).toBe(worker.pid);
    expect(worker.metrics?.workingSetKiB).toBeGreaterThan(0);
    expect(snapshot.daemon.pid).not.toBe(worker.pid);
    expect(snapshot.daemon.workingSetKiB).toBeGreaterThan(0);
    expect(await client.agentWork.api.homedAgents()).toEqual([]);
    expect(await client.agentWork.api.turnRuns(crypto.randomUUID())).toEqual([]);
    const duplicate = connect();
    try {
      await rejects(duplicate.organization());
    } finally {
      await duplicate.shutdown();
    }
    await client.shutdown();
    organization = "";
    await rejects(client.organization());
    await client.shutdown();
    organization = "workspace-two";
    expect(await client.organization()).toBe(organization);
    expect(await client.harness.api.status()).toEqual({ connected: false });
  } finally {
    await client.shutdown();
  }
}, 60_000);

test("native agent processes use the physical directory outside the ASAR", () => {
  const root = tmpdir();
  expect(daemonEntry(pathToFileURL(join(root, "app.asar", "app.js")).href, true)).toBe(
    join(root, "app.asar.unpacked", "agent-daemon.mjs"),
  );
  expect(daemonEntry(pathToFileURL(join(root, "src", "main.ts")).href, false)).toBe(
    join(root, ".runtime", "agent-daemon.mjs"),
  );
});
