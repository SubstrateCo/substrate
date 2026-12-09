import { mcpTools } from "@substrate/contracts/agent-tools/tools";

import { idempotentRequests, tasks } from "../../../../../packages/database/src/schema";
import { mcpFixture } from "../../../../../packages/database/src/testing/agent-work/mcp";
import { dmTurn } from "../../../../../packages/database/src/testing/agent-work/turns";
import { setupDatabase } from "../../../../../packages/database/src/testing/database/database";
import { scopeFixture } from "../../test-support";
import { createSharpImageCodec } from "../files/images/image";
import { createMcpService } from "./service";
import { memoryStorage } from "./test-support";
import { expect, spyOn, test } from "bun:test";

const f = setupDatabase();

test("invalid fresh tool output rolls back its write and never reaches the publisher", async () => {
  const { agent, dm, turn } = await mcpFixture(f);
  const project = await f.forActor(f.alice).projects.create({ name: "Work" });
  let published = false;
  const service = createMcpService({
    db: f.db,
    readOnlyDb: f.db,
    publish: async (committed) => {
      published = true;
      return committed.result;
    },
    storage: memoryStorage(),
    images: createSharpImageCodec(),
  });
  const parse = mcpTools.create_task.output.parse.bind(mcpTools.create_task.output);
  const output = spyOn(mcpTools.create_task.output, "parse").mockImplementation(() =>
    parse({ id: "invalid" }),
  );
  try {
    expect(
      await service.callAgentTool(
        {
          ...scopeFixture(),
          userId: "alice",
          organizationId: f.orgA,
          installationId: agent.identity.installationId,
        },
        {
          organizationId: f.orgA,
          agentId: agent.agentId,
          tool: "create_task",
          turn: await turn(dmTurn(dm.id)),
          input: { requestId: crypto.randomUUID(), projectId: project.entityId, title: "Rollback" },
        },
      ),
    ).toMatchObject({ success: false });
    expect(output).toHaveBeenCalledTimes(1);
  } finally {
    output.mockRestore();
  }
  expect(published).toBe(false);
  expect(await f.db.select().from(tasks)).toEqual([]);
  expect(await f.db.select().from(idempotentRequests)).toEqual([]);
});
