import { createDeviceSupervisor, type SupervisorPorts, type DeviceOwner } from "./supervisor.ts";
import { expect, test } from "bun:test";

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
  let alive = true;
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
      return {
        runtime,
        alive: () => alive,
        stop: async () => {
          calls.push("stop");
          alive = false;
        },
        detach: () => {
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

test("always-on background persistence detaches bundled daemon when OS service install is unavailable", async () => {
  const f = fixture({
    settings: async () => ({ mode: "bundled_local", backgroundPersistence: true }),
    service: async () => {
      throw new Error("Service manager unavailable");
    },
  });
  expect(await f.supervisor.getStatus()).toMatchObject({
    state: "running",
    ownership: "bundled",
    backgroundPersistence: true,
  });
  await f.supervisor.shutdown();
  expect(f.calls.at(-1)).toBe("detach");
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

test("legacy data requires one explicit reconnect before pairing and adopting agents", async () => {
  const f = fixture({ legacyInstallationId: async () => installationId });
  expect(await f.supervisor.getStatus()).toMatchObject({
    state: "needs_reconnect",
    legacyInstallationId: installationId,
    deviceId: null,
  });
  expect(f.calls).toEqual([]);
  expect(await f.supervisor.reconnect({ adoptAgents: true })).toMatchObject({
    state: "running",
    legacyInstallationId: null,
  });
  expect(f.calls).toEqual([`adopt:${installationId}`, "spawn"]);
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
