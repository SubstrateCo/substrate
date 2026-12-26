import { hostWork } from "../../../../../packages/database/src/testing/agent-work/agent-work";
import { hostFixture } from "../../../../../packages/database/src/testing/agent-work/host";
import { setupDatabase } from "../../../../../packages/database/src/testing/database/database";
import { scopeFixture } from "../../test-support";
import { createSharpImageCodec } from "../files/images/image";
import { createMcpService } from "./service";
import { memoryStorage } from "./test-support";
import { expect, test } from "bun:test";

const f = setupDatabase();
test("draft scripts run under a live lease and return only diagnostics unless a frame was requested", async () => {
  const base = await hostFixture(f, "Preview " + crypto.randomUUID());
  const service = createMcpService({
    rateLimiter: { consume: async () => ({ allowed: true, retryAfterSeconds: 0 }) },
    db: f.db,
    storage: memoryStorage(),
    images: createSharpImageCodec(),
    publish: async (c) => c.result,
  });
  await base.alice.sendMessage(base.dm.id, "Review this draft");
  const [claim] = await base.claim();
  const turn = { turnId: claim!.turn.id, attempt: 1 };
  const host = await hostWork(f.db, base.agent.identity);
  await host.start(turn.turnId, { attempt: 1, droppedItemIds: [] });
  const scope = {
    ...scopeFixture(),
    userId: "alice",
    organizationId: f.orgA,
    installationId: base.agent.identity.installationId,
  };
  const definition = { script: 'return {type:"Text",props:{text:"Draft"}}' };
  const call = (viewport: string, attempt = 1) =>
    service.callAgentTool(scope, {
      tool: "preview_interface",
      input: { definition, viewport },
      organizationId: f.orgA,
      agentId: base.agent.agentId,
      turn: { ...turn, attempt },
    });
  const check = await call("check");
  expect(check).toEqual({ success: true, data: { total: 1, counts: { Text: 1 }, issues: [] } });
  const visual = await call("mobile");
  expect(visual).toMatchObject({
    success: true,
    data: { root: { type: "Text", props: { text: "Draft" } } },
  });
  expect(JSON.stringify(visual)).not.toContain("script");
  expect(await call("desktop", 2)).toMatchObject({ success: false });
  expect(await f.forActor(f.alice).interfaces.list()).toHaveLength(0);
});
