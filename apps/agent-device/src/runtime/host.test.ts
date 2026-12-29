import { runtimeFixture } from "@substrate/agent-host/testing";

import { DeviceAuthority } from "../platform/authority.ts";
import { createPlatformClient } from "../platform/client.ts";
import { materializeMigrations } from "../storage/migrations.ts";
import { pairingFixture, temporaryDirectory } from "../test-support.ts";
import { startAutonomousHost } from "./host.ts";
import { expect, test } from "bun:test";
import { Effect } from "effect";
import { rejects } from "node:assert/strict";
import { join } from "node:path";

async function hostOptions(directory: string, client: ReturnType<typeof createPlatformClient>) {
  return {
    authority: new DeviceAuthority(client),
    installationId: crypto.randomUUID(),
    path: join(directory, "work.sqlite"),
    migrationsDirectory: await materializeMigrations(directory),
    device: { name: "Test", platform: process.platform },
    harness: {
      synchronize: async () => {},
      execute: async () => {
        throw new Error("No harness execution expected.");
      },
      closeOrganization: async () => {},
    },
    notify() {},
  };
}

test("a forbidden workspace request leaves the other workspace active when the device is valid", async () => {
  const directory = await temporaryDirectory();
  const { state } = pairingFixture();
  let verified = false;
  const client = createPlatformClient({
    state,
    save: async () => {},
    onFenced: () => {},
    fetch: async (input, init) => {
      const url = new URL(input);
      const headers = new Headers(init?.headers);
      expect(headers.get("authorization")).toBe(`Bearer ${state.credentials.deviceAccessToken}`);
      expect(headers.get("X-Substrate-Runtime-Epoch")).toBe(String(state.credentials.runtimeEpoch));
      if (url.pathname === "/api/v1/devices/me") {
        verified = true;
        return Response.json({ success: true, data: { deviceId: state.credentials.deviceId } });
      }
      if (url.searchParams.get("organizationId") === "org-a")
        return Response.json({ success: false, error: { code: "FORBIDDEN" } }, { status: 403 });
      expect(url.searchParams.get("organizationId")).toBe("org-b");
      return Response.json({ success: true, data: { status: "pending", outcome: null } });
    },
  });
  try {
    const options = await hostOptions(directory.path, client);
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const host = yield* startAutonomousHost(options);
          yield* Effect.promise(async () => {
            const denied = host.server.requestStatus("org-a", crypto.randomUUID());
            await rejects(denied, { code: "FORBIDDEN" });
            expect(verified).toBe(true);
            expect(client.active()).toBe(true);
            const request = await host.server.requestStatus("org-b", crypto.randomUUID());
            expect(request.status).toBe("pending");
          });
        }),
      ),
    );
  } finally {
    await directory.close();
  }
});

test("MCP approval waiters wake on their organization's realtime hint and fall back when disconnected", async () => {
  const directory = await temporaryDirectory();
  const { state } = pairingFixture();
  const client = createPlatformClient({
    state,
    save: async () => {},
    onFenced: () => {},
    fetch: async () => Response.json({ success: true, data: {} }),
  });
  try {
    const options = await hostOptions(directory.path, client);
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const host = yield* startAutonomousHost(options);
          expect(host.nextChange("org-a", 60_000)).toBeNull();
          host.receive({ type: "ready", version: 1 });
          yield* Effect.promise(async () => {
            let woken = false;
            const pending = host.nextChange("org-a", 60_000)!.then(() => {
              woken = true;
            });
            host.receive({
              type: "change",
              version: 1,
              id: crypto.randomUUID(),
              organizationId: null,
              domain: "agent-work",
              workOrganizationId: "org-b",
            });
            await Promise.resolve();
            expect(woken).toBe(false);
            host.receive({
              type: "change",
              version: 1,
              id: crypto.randomUUID(),
              organizationId: null,
              domain: "agent-work",
              workOrganizationId: "org-a",
            });
            await pending;
            expect(woken).toBe(true);
            const disconnected = host.nextChange("org-a", 60_000)!;
            host.receive({ type: "status", status: "disconnected" });
            await disconnected;
            expect(host.nextChange("org-a", 60_000)).toBeNull();
          });
        }),
      ),
    );
  } finally {
    await directory.close();
  }
});

test("the autonomous host executes and persists a leased turn with zero UI clients", async () => {
  const fixture = await runtimeFixture();
  try {
    await fixture.runtime.start();
    const message = await fixture.message({ body: "Run while all UI clients are closed." });
    await fixture.settle();
    const turn = fixture.turns().find((turn) => turn.turnId === message.turnId)!;
    expect(turn.context).toMatchObject({ turnId: message.turnId, attempt: 1 });
    expect(fixture.hostCalls("start")).toHaveLength(1);
    await fixture.completeWithReply(message.turnId);
    await fixture.settle();
    expect((await fixture.runtime.turnEvents(message.turnId)).map((e) => e.kind)).toContain(
      "turn_finished",
    );
    expect(fixture.hostCalls("finish")).toHaveLength(1);
  } finally {
    await fixture.close();
  }
});
