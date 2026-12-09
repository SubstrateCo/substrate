import type { RealtimeHint } from "@substrate/contracts/realtime";

import type { PresenceRealtime } from "../presence/realtime";
import { createRealtimeHub } from "./hub";
import { dispatchRealtimeChanges } from "./service";
import { expect, test } from "bun:test";

test("dispatch forwards to presence only the changes that can alter who sees whom", async () => {
  const reauthorizations: Pick<RealtimeHint, "audience" | "domain">[][] = [];
  const preferences: string[] = [];
  const calls: string[] = [];
  const presence: PresenceRealtime = {
    async open() {},
    close() {},
    pong() {},
    message() {},
    async receive() {},
    async reauthorize(changes) {
      reauthorizations.push(changes ?? []);
    },
    async preferencesChanged(userId) {
      preferences.push(userId);
    },
    async callsChanged(userId) {
      calls.push(userId);
    },
  };
  const hub = createRealtimeHub({
    authenticate: async () => null,
    recipients: async () => () => false,
    reportFailure: () => {
      throw new Error("Unexpected failure");
    },
    presence,
  });
  const change = (domain: RealtimeHint["domain"], audience: RealtimeHint["audience"]) => ({
    id: crypto.randomUUID(),
    domain,
    audience,
  });
  // Who sees whom changes with membership, sessions, conversations and connections.
  const visibility = [
    change("access", ["organization", "org"]),
    change("access", ["conversation", "channel"]),
    change("access", ["user", "alice"]),
    change("organization", ["organization", "org"]),
    change("session", ["user", "alice"]),
  ];
  await dispatchRealtimeChanges(hub, presence, [
    // Access to one record never changes presence: no peer rereads its people.
    change("access", ["entity", "org", "record"]),
    change("access", ["actor", "org", "person"]),
    ...visibility,
    change("presence-preferences", ["user", "alice"]),
    change("presence-calls", ["user", "bob"]),
    change("messaging", ["organization", "org"]),
  ]);
  expect(reauthorizations).toEqual([visibility]);
  expect(preferences).toEqual(["alice"]);
  expect(calls).toEqual(["bob"]);
  await dispatchRealtimeChanges(hub, presence, [
    { id: crypto.randomUUID(), domain: "profile", audience: ["user", "alice"] },
  ]);
  expect(reauthorizations).toHaveLength(1);
});
