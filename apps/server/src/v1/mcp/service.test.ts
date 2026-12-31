import { mcpTools } from "@substrate/contracts/agent-tools/tools";
import { executeOwnerInstruction } from "@substrate/database/mcp";

import { idempotentRequests, workspaceTasks } from "../../../../../packages/database/src/schema";
import { mcpFixture } from "../../../../../packages/database/src/testing/agent-work/mcp";
import { dmTurn } from "../../../../../packages/database/src/testing/agent-work/turns";
import { setupDatabase } from "../../../../../packages/database/src/testing/database/database";
import { recordQueries } from "../../../../../packages/database/src/testing/queries";
import { serviceResult } from "../../shared/service-result";
import { scopeFixture } from "../../test-support";
import { storageFileReader } from "../files/agent-file-reader";
import { createSharpImageCodec } from "../files/images/image";
import { createMcpService } from "./service";
import { memoryStorage } from "./test-support";
import { expect, mock, spyOn, test } from "bun:test";

const f = setupDatabase();

test("a denied MCP batch charges every task and executes zero database or publication work", async () => {
  const { db, queries } = recordQueries();
  const consume = mock(async () => ({ allowed: false, retryAfterSeconds: 10 }));
  let publications = 0;
  const service = createMcpService({
    db,
    storage: memoryStorage(),
    images: createSharpImageCodec(),
    rateLimiter: { consume },
    publish: async (committed) => {
      publications++;
      return committed.result;
    },
  });
  const result = await service.callAgentTool(scopeFixture(), {
    organizationId: "org",
    agentId: crypto.randomUUID(),
    turn: { turnId: crypto.randomUUID(), attempt: 1 },
    tool: "update_tasks",
    input: {
      requestId: crypto.randomUUID(),
      updates: Array.from({ length: 100 }, () => ({
        recordId: crypto.randomUUID(),
        changes: { title: "Updated" },
      })),
    },
  });
  expect(result).toMatchObject({
    success: false,
    error: { code: "RATE_LIMITED", retryAfterSeconds: 10 },
  });
  expect(consume.mock.calls[0]).toMatchObject([{ name: "user-tool-writes" }, ["user-1"], 100]);
  expect(queries).toHaveLength(0);
  expect(publications).toBe(0);
});

test("a denied upload performs zero authorization, storage preparation or database work", async () => {
  const { db, queries } = recordQueries();
  const storage = memoryStorage();
  const service = createMcpService({
    db,
    storage,
    images: createSharpImageCodec(),
    rateLimiter: { consume: async () => ({ allowed: false, retryAfterSeconds: 1 }) },
    publish: async (committed) => committed.result,
  });
  expect(
    await service.callAgentTool(scopeFixture(), {
      organizationId: "org",
      agentId: crypto.randomUUID(),
      turn: { turnId: crypto.randomUUID(), attempt: 1 },
      tool: "upload_file",
      input: {
        requestId: crypto.randomUUID(),
        files: [
          {
            filename: "report.txt",
            contentType: "text/plain",
            data: Buffer.from("report").toString("base64"),
          },
        ],
      },
    }),
  ).toMatchObject({ success: false, error: { code: "RATE_LIMITED" } });
  expect(queries).toHaveLength(0);
  expect(storage.objects.size).toBe(0);
});

test("invalid fresh tool output rolls back its write and never reaches the publisher", async () => {
  const { agent, dm, turn } = await mcpFixture(f);
  const project = await f.forActor(f.alice).projects.create({ name: "Work" });
  let published = false;
  const publish = async <T>(committed: { result: T }) => {
    published = true;
    return committed.result;
  };
  const parse = mcpTools.create_tasks.output.parse.bind(mcpTools.create_tasks.output);
  const output = spyOn(mcpTools.create_tasks.output, "parse").mockImplementation(() =>
    parse({ id: "invalid" }),
  );
  try {
    const owner = { userId: "alice", organizationId: f.orgA };
    const currentTurn = await turn(dmTurn(dm.id));
    expect(
      await serviceResult(async () =>
        publish(
          await executeOwnerInstruction(
            f.db,
            owner,
            {
              ...owner,
              installationId: agent.identity.installationId,
              userAgentId: agent.agentId,
            },
            "create_tasks",
            {
              requestId: crypto.randomUUID(),
              records: [{ projectId: project.entityId, title: "Rollback" }],
            },
            currentTurn,
            storageFileReader(memoryStorage(), createSharpImageCodec()),
          ),
        ),
      ),
    ).toMatchObject({ success: false });
    expect(output).toHaveBeenCalledTimes(1);
  } finally {
    output.mockRestore();
  }
  expect(published).toBe(false);
  expect(await f.db.select().from(workspaceTasks(f.orgA))).toEqual([]);
  expect(await f.db.select().from(idempotentRequests)).toEqual([]);
});
