import { createDeviceSupervisor, type SupervisorPorts, type DeviceOwner } from "./supervisor.ts";
import { expect, test } from "bun:test";
import { rejects } from "node:assert/strict";

const deviceId = "de90ea5a-39a5-4f48-a06e-908da7d83502";
const installationId = "60f631dc-1e43-449b-a615-1f0765135a96";
const runtime = { deviceId, endpoint: "http://127.0.0.1:43121", bootstrapToken: "x".repeat(43) };

test("remote-only mode uninstalls a managed service and clears background persistence", async () => {
  const f = fixture();
  await f.supervisor.getStatus();
  f.ports.service = async (_owner, action) => {
    f.calls.push(action);
    f.ports.discover = async () => (action === "install" ? runtime : null);
  };
  await f.supervisor.setBackgroundPersistence(true);
  expect(await f.supervisor.setMode("remote_only")).toMatchObject({
    state: "stopped",
    mode: "remote_only",
    backgroundPersistence: false,
    endpoint: null,
  });
  expect(f.calls.filter((call) => call === "uninstall")).toHaveLength(1);
  await f.supervisor.shutdown();
});

test("compatibility suspension stops the shell-managed background service", async () => {
  const f = fixture();
  await f.supervisor.getStatus();
  f.ports.service = async (_owner, action) => {
    f.calls.push(action);
    f.ports.discover = async () => (action === "install" ? runtime : null);
  };
  await f.supervisor.setBackgroundPersistence(true);
  await f.supervisor.suspend(true);
  expect(f.calls.at(-1)).toBe("uninstall");
  await f.supervisor.shutdown();
});
function fixture(overrides: Partial<SupervisorPorts> = {}) {
  const calls: string[] = [];
  let paired = false;
  const owner: DeviceOwner = {
    userId: "owner",
    platformOrigin: "https://api.example",
    organizationIds: ["org"],
  };
  const ports: SupervisorPorts = {
    settings: async () => ({ mode: "bundled_local", backgroundPersistence: false }),
    saveSettings: async () => {
      calls.push("save");
    },
    owner: async () => owner,
    legacyInstallationId: async () => null,
    discover: async () => null,
    prepare: async () => ({
      installationId,
      publicKeyThumbprint: "x".repeat(43),
      deviceId: paired ? deviceId : null,
      userId: paired ? owner.userId : null,
      platformOrigin: paired ? owner.platformOrigin : null,
    }),
    pair: async (_owner, _identity, adopt) => {
      calls.push(adopt ? `adopt:${adopt}` : "pair");
      paired = true;
    },
    start: async () => {
      calls.push("spawn");
      let alive = true;
      return {
        runtime: Promise.resolve(runtime),
        alive: () => alive,
        stop: async () => {
          calls.push("stop");
          alive = false;
        },
        detach: async () => {
          calls.push("detach");
        },
      };
    },
    service: async (_owner, action) => {
      calls.push(action);
    },
    changed: () => {},
    ...overrides,
  };
  return { calls, ports, supervisor: createDeviceSupervisor(ports) };
}

test("bundled mode silently pairs a verified first-time owner before spawning once", async () => {
  const f = fixture();
  const [status] = await Promise.all([f.supervisor.getStatus(), f.supervisor.getStatus()]);
  expect(status).toMatchObject({
    mode: "bundled_local",
    state: "running",
    ownership: "bundled",
    ...runtime,
  });
  expect(f.calls).toEqual(["pair", "spawn"]);
  await f.supervisor.shutdown();
  expect(f.calls.at(-1)).toBe("stop");
});

for (const mode of ["bundled_local", "external_local"] as const) {
  test(`${mode} attaches to an existing daemon and never terminates it on quit`, async () => {
    const f = fixture({
      settings: async () => ({ mode, backgroundPersistence: false }),
      discover: async () => runtime,
    });
    expect(await f.supervisor.getStatus()).toMatchObject({
      state: "running",
      ownership: "external",
    });
    await f.supervisor.shutdown();
    expect(f.calls).toEqual([]);
  });
}

for (const outcome of ["success", "fallback"] as const) {
  test(`persistent startup publishes only the surviving host on service ${outcome}`, async () => {
    const serviceRuntime = { ...runtime, endpoint: "http://127.0.0.1:43122" };
    const endpoints: { endpoint: string; attempted: boolean }[] = [];
    let attempted = false;
    const f = fixture({
      settings: async () => ({ mode: "bundled_local", backgroundPersistence: true }),
      discover: async () => (attempted && outcome === "success" ? serviceRuntime : null),
      service: async (_owner, action) => {
        f.calls.push(action);
        if (action !== "install") return;
        attempted = true;
        if (outcome === "fallback") throw new Error("Service manager unavailable");
      },
      changed: ({ endpoint }) => {
        if (endpoint) endpoints.push({ endpoint, attempted });
      },
    });
    const fallback = outcome === "fallback";
    const expected = fallback ? runtime : serviceRuntime;
    expect(await f.supervisor.getStatus()).toMatchObject({
      state: "running",
      ownership: fallback ? "bundled" : "external",
      backgroundPersistence: true,
      endpoint: expected.endpoint,
    });
    expect(endpoints).toEqual([{ endpoint: expected.endpoint, attempted: true }]);
    expect(f.calls.filter((call) => call === "install")).toHaveLength(1);
    expect(f.calls.filter((call) => call === "spawn")).toHaveLength(fallback ? 1 : 0);
    await f.supervisor.shutdown();
    expect(f.calls).not.toContain("stop");
    expect(f.calls).not.toContain("uninstall");
    if (fallback) expect(f.calls).toContain("detach");
  });
}

test("a service discovered after a startup timeout prevents a competing fallback child", async () => {
  const serviceRuntime = { ...runtime, bootstrapToken: "s".repeat(43) };
  let registered = false;
  const f = fixture({
    settings: async () => ({ mode: "bundled_local", backgroundPersistence: true }),
    discover: async () => (registered ? serviceRuntime : null),
    service: async (_owner, action) => {
      if (action !== "install") return;
      registered = true;
      throw new Error("Timed out waiting for service discovery");
    },
  });
  const status = await f.supervisor.getStatus();
  await f.supervisor.shutdown();
  expect(f.calls).not.toContain("spawn");
  expect(status).toMatchObject({ state: "running", ownership: "external", ...serviceRuntime });
});

test("external mode never pairs or spawns when no daemon exists", async () => {
  const f = fixture({
    settings: async () => ({ mode: "external_local", backgroundPersistence: false }),
  });
  expect(await f.supervisor.getStatus()).toMatchObject({ state: "stopped", ownership: "none" });
  expect(f.calls).toEqual([]);
});

test("remote-only mode stops only the child owned by Electron and clears local authority", async () => {
  const f = fixture();
  await f.supervisor.getStatus();
  expect(await f.supervisor.setMode("remote_only")).toMatchObject({
    state: "stopped",
    ownership: "none",
    endpoint: null,
    bootstrapToken: null,
  });
  expect(f.calls.filter((call) => call === "stop")).toHaveLength(1);
  await f.supervisor.getStatus();
  expect(f.calls.filter((call) => call === "spawn")).toHaveLength(1);
});

test("legacy agents are automatically adopted for a verified owner", async () => {
  const f = fixture({ legacyInstallationId: async () => installationId });
  expect(await f.supervisor.getStatus()).toMatchObject({
    state: "running",
    legacyInstallationId: null,
  });
  expect(f.calls).toEqual([`adopt:${installationId}`, "spawn"]);
  await f.supervisor.shutdown();
});

test("failed automatic adoption waits for explicit reconnect instead of retrying on polls", async () => {
  const f = fixture({ legacyInstallationId: async () => installationId });
  const pair = f.ports.pair.bind(f.ports);
  f.ports.pair = async () => {
    f.calls.push("failed-adoption");
    throw new Error("Adoption unavailable");
  };
  expect(await f.supervisor.getStatus()).toMatchObject({
    state: "needs_reconnect",
    legacyInstallationId: installationId,
    endpoint: null,
    bootstrapToken: null,
  });
  await f.supervisor.getStatus();
  expect(f.calls).toEqual(["failed-adoption"]);
  f.ports.pair = pair;
  expect(await f.supervisor.reconnect({ adoptAgents: true })).toMatchObject({
    state: "running",
    legacyInstallationId: null,
  });
  expect(f.calls).toEqual(["failed-adoption", `adopt:${installationId}`, "spawn"]);
  await f.supervisor.shutdown();
});

test("an account change during legacy lookup prevents pairing and adoption", async () => {
  const f = fixture();
  f.ports.legacyInstallationId = async () => {
    f.ports.owner = async () => null;
    return installationId;
  };
  expect(await f.supervisor.getStatus()).toMatchObject({
    state: "stopped",
    bootstrapToken: null,
  });
  expect(f.calls).toEqual([]);
});

test("update shutdown stops a persistent owned child rather than detaching it", async () => {
  const f = fixture({
    settings: async () => ({ mode: "bundled_local", backgroundPersistence: true }),
    service: async () => {
      throw new Error("Service manager unavailable");
    },
  });
  await f.supervisor.getStatus();
  f.calls.length = 0;
  await f.supervisor.shutdown({ forUpdate: true });
  expect(f.calls).toEqual(["stop"]);
});

test("update shutdown never stops a discovered external daemon", async () => {
  const f = fixture({
    settings: async () => ({ mode: "bundled_local", backgroundPersistence: true }),
    discover: async () => runtime,
  });
  await f.supervisor.getStatus();
  await f.supervisor.shutdown({ forUpdate: true });
  expect(f.calls).toEqual([]);
});

test("update preparation drains the verified managed service and fences later reconciliations", async () => {
  const f = fixture({
    settings: async () => ({ mode: "bundled_local", backgroundPersistence: true }),
  });
  f.ports.service = async (_owner, action) => {
    f.calls.push(action);
    f.ports.discover = async () => (action === "install" ? runtime : null);
  };
  await f.supervisor.getStatus();
  f.calls.length = 0;
  await f.supervisor.prepareUpdate();
  await f.supervisor.getStatus();
  await f.supervisor.shutdown({ forUpdate: true });
  expect(f.calls).toEqual(["prepare-update"]);
});

test("failed service verification blocks update preparation without closing the supervisor", async () => {
  const f = fixture();
  await f.supervisor.getStatus();
  f.calls.length = 0;
  f.ports.service = async () => {
    throw new Error("Task ownership mismatch");
  };
  await rejects(f.supervisor.prepareUpdate(), /Task ownership mismatch/);
  expect(await f.supervisor.getStatus()).toMatchObject({
    state: "running",
    endpoint: runtime.endpoint,
  });
  expect(f.calls).toEqual([]);
  await f.supervisor.shutdown();
});

test("offline update preparation does not request a backend session", async () => {
  const f = fixture({
    owner: async () => {
      throw new Error("Update preparation must not contact the backend");
    },
    service: async (owner, action) => {
      expect(owner).toBeNull();
      expect(action).toBe("prepare-update");
    },
  });
  await f.supervisor.prepareUpdate();
  await f.supervisor.shutdown({ forUpdate: true });
});

for (const action of ["disable", "remote_only"] as const) {
  test(`account B requesting ${action} leaves account A's service installed`, async () => {
    let serviceOwner: string | undefined;
    const otherRuntime = { ...runtime, deviceId: crypto.randomUUID(), bootstrapToken: null };
    const f = fixture({
      discover: async ({ userId }) => {
        if (userId === "other") return otherRuntime;
        return userId === serviceOwner ? runtime : null;
      },
      service: async (owner, operation) => {
        if (operation === "install") serviceOwner = owner?.userId;
        if (operation === "uninstall" && owner?.userId === serviceOwner) serviceOwner = undefined;
      },
    });
    await f.supervisor.getStatus();
    await f.supervisor.setBackgroundPersistence(true);
    expect(serviceOwner).toBe("owner");
    await f.supervisor.suspend();
    f.ports.owner = async () => ({
      userId: "other",
      platformOrigin: "https://api.example",
      organizationIds: ["other-org"],
    });
    expect(await f.supervisor.getStatus()).toMatchObject(otherRuntime);
    if (action === "disable") await f.supervisor.setBackgroundPersistence(false);
    else await f.supervisor.setMode("remote_only");
    await f.supervisor.shutdown();
    expect(serviceOwner).toBe("owner");
  });

  test(`service fallback permits ${action} without keeping a detached child`, async () => {
    const f = fixture({
      settings: async () => ({ mode: "bundled_local", backgroundPersistence: true }),
      service: async (_owner, action) => {
        if (action === "install") throw new Error("Service manager unavailable");
      },
    });
    await f.supervisor.getStatus();
    f.calls.length = 0;
    const status =
      action === "disable"
        ? await f.supervisor.setBackgroundPersistence(false)
        : await f.supervisor.setMode("remote_only");
    expect(status).toMatchObject({
      backgroundPersistence: false,
      state: action === "disable" ? "running" : "stopped",
    });
    await f.supervisor.shutdown();
    expect(f.calls.filter((call) => call === "stop")).toHaveLength(1);
    expect(f.calls).not.toContain("detach");
  });
}

test("shutdown cancels bundled fallback startup and skips queued reconciliations", async () => {
  const ready = Promise.withResolvers<typeof runtime>();
  const started = Promise.withResolvers<void>();
  const f = fixture({
    settings: async () => ({ mode: "bundled_local", backgroundPersistence: true }),
    service: async (_owner, action) => {
      f.calls.push(action);
      throw new Error("Service manager unavailable");
    },
    start: async () => {
      f.calls.push("spawn");
      started.resolve();
      return {
        runtime: ready.promise,
        alive: () => true,
        stop: async () => {
          f.calls.push("stop-startup");
          ready.reject(new Error("Startup cancelled"));
        },
        detach: async () => {
          f.calls.push("detach-startup");
        },
      };
    },
  });
  const first = f.supervisor.getStatus();
  const queued = f.supervisor.getStatus();
  await started.promise;
  f.ports.owner = async () => {
    f.calls.push("owner-after-shutdown");
    return null;
  };
  await f.supervisor.shutdown();
  await Promise.all([first, queued]);
  expect(f.calls).toEqual(["pair", "install", "spawn", "stop-startup"]);
  expect(await f.supervisor.getStatus()).toMatchObject({ state: "stopped", endpoint: null });
});

test("shutdown during preparation does not pair or spawn after preparation returns", async () => {
  const prepared = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const f = fixture();
  const prepare = f.ports.prepare.bind(f.ports);
  f.ports.prepare = async (owner) => {
    prepared.resolve();
    await release.promise;
    return prepare(owner);
  };
  const checking = f.supervisor.getStatus();
  await prepared.promise;
  const closing = f.supervisor.shutdown();
  release.resolve();
  await Promise.all([checking, closing]);
  expect(f.calls).toEqual([]);
});

test("a signed-out or unverified owner never receives a token or pairs a local device", async () => {
  const f = fixture({ owner: async () => null });
  expect(await f.supervisor.getStatus()).toMatchObject({ state: "stopped", bootstrapToken: null });
  expect(f.calls).toEqual([]);
});

test("pairing rechecks the account before exposing or spawning local authority", async () => {
  const f = fixture();
  f.ports.pair = async () => {
    f.ports.owner = async () => null;
  };
  await f.supervisor.getStatus();
  expect(f.calls).not.toContain("spawn");
});

test("background persistence transfers lifetime to a service and quit leaves it running", async () => {
  const f = fixture();
  await f.supervisor.getStatus();
  f.ports.service = async (_owner, action) => {
    f.calls.push(action);
    f.ports.discover = async () => (action === "install" ? runtime : null);
  };
  expect(await f.supervisor.setBackgroundPersistence(true)).toMatchObject({
    backgroundPersistence: true,
    ownership: "external",
  });
  expect(f.calls).toEqual(["pair", "spawn", "stop", "install", "save"]);
  await f.supervisor.shutdown();
  expect(f.calls).not.toContain("uninstall");
});

test("switching accounts drops the previous account's endpoint and bootstrap token", async () => {
  const f = fixture({ discover: async () => runtime });
  await f.supervisor.getStatus();
  f.ports.owner = async () => null;
  expect(await f.supervisor.getStatus()).toMatchObject({
    state: "stopped",
    deviceId: null,
    bootstrapToken: null,
  });
  expect(f.calls).toEqual([]);
});
