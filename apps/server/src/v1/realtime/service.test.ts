import type { RealtimeHint } from "@substrate/contracts/realtime";

import type { PresenceRealtime } from "../presence/realtime";
import { createRealtimeHub } from "./hub";
import { dispatchRealtimeChanges } from "./service";
import { expect, test } from "bun:test";

test("dispatch forwards only authorization changes with their audiences to presence", async () => {
  const reauthorizations: Pick<RealtimeHint, "audience" | "domain">[][] = [];
  const preferences: string[] = [];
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
  };
  const hub = createRealtimeHub({
    authenticate: async () => null,
    recipients: async () => () => false,
    reportFailure: () => {
      throw new Error("Unexpected failure");
    },
    presence,
  });
  const access = {
    id: crypto.randomUUID(),
    domain: "access",
    audience: ["entity", "org", "record"],
  } as const;
  const session = {
    id: crypto.randomUUID(),
    domain: "session",
    audience: ["user", "alice"],
  } as const;
  await dispatchRealtimeChanges(hub, presence, [
    access,
    session,
    { id: crypto.randomUUID(), domain: "presence-preferences", audience: ["user", "alice"] },
    { id: crypto.randomUUID(), domain: "messaging", audience: ["organization", "org"] },
  ]);
  expect(reauthorizations).toEqual([[access, session]]);
  expect(preferences).toEqual(["alice"]);
  await dispatchRealtimeChanges(hub, presence, [
    { id: crypto.randomUUID(), domain: "profile", audience: ["user", "alice"] },
  ]);
  expect(reauthorizations).toHaveLength(1);
});
