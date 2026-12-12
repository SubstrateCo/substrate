import { sessionKeys } from "@substrate/contracts/agent-work";

import { hostFixture } from "../../../testing/agent-work/host";
import { setupDatabase } from "../../../testing/database/database";
import { probeHost } from "../host/claims/reconcile";
import {
  automaticBurst,
  automaticStartAllowed,
  refillMs,
  reserveAutomaticStart,
} from "./device-budget";
import { expect, test } from "bun:test";

const f = setupDatabase();

test("a device awaiting refill retains maintenance and accepts a direct request", async () => {
  const x = await hostFixture(f);
  const session = await x.session({ kind: "memory", key: sessionKeys.memory(x.agent.agentId) });
  const review = await x.item(session, { source: "reflect", through: "1" });
  const now = new Date();
  for (let i = 0; i < automaticBurst; i++)
    await reserveAutomaticStart(f.db, x.identity.deviceId, now);
  const due = new Date(+now + refillMs);
  expect(await x.claim({}, now)).toEqual([]);
  expect((await probeHost(f.db, x.identity, now)).nextAvailableAt).toBe(due.toISOString());
  await x.alice.sendMessage(x.dm.id, "Please reply");
  expect((await x.claim({}, new Date(+now + refillMs - 1))).map((row) => row.turn.kind)).toEqual([
    "interactive",
  ]);
  expect((await x.claim({}, due)).flatMap((row) => row.items.map((item) => item.id))).toEqual([
    review.id,
  ]);
});

test("concurrent background starts share a device burst and regain one start per interval", async () => {
  const x = await hostFixture(f);
  const id = x.identity.deviceId;
  const now = new Date();
  const starts = await Promise.all(
    Array.from({ length: automaticBurst + 3 }, () => reserveAutomaticStart(f.db, id, now)),
  );
  expect(starts.filter(Boolean)).toHaveLength(automaticBurst);
  expect(await automaticStartAllowed(f.db, id, new Date(+now + refillMs - 1))).toBe(false);
  const later = new Date(+now + refillMs);
  const refill = await Promise.all([
    reserveAutomaticStart(f.db, id, later),
    reserveAutomaticStart(f.db, id, later),
  ]);
  expect(refill.filter(Boolean)).toHaveLength(1);
});
