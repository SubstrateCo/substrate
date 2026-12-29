import { runtimeFixture } from "@substrate/agent-host/testing";

import { DeviceAuthority } from "../platform/authority.ts";
import { createPlatformClient } from "../platform/client.ts";
import { materializeMigrations } from "../storage/migrations.ts";
import { pairingFixture, temporaryDirectory } from "../test-support.ts";
import { startAutonomousHost } from "./host.ts";
import { expect, test } from "bun:test";
import { Effect } from "effect";
import { join } from "node:path";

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
    const migrationsDirectory = await materializeMigrations(directory.path);
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const host = yield* startAutonomousHost({
            authority: new DeviceAuthority(client),
            installationId: crypto.randomUUID(),
            path: join(directory.path, "work.sqlite"),
            migrationsDirectory,
            device: { name: "Test", platform: process.platform },
            harness: {
              synchronize: async () => {},
              execute: async () => {
                throw new Error("No harness execution expected.");
              },
              closeOrganization: async () => {},
            },
            notify() {},
          });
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
