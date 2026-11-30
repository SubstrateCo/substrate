import { mcpTools, type ServerToolName } from "@substrate/contracts/agent-tools/tools";
import type { JsonObject } from "@substrate/contracts/harness-runtime";

import { claimOne, host, registerDevice } from "../test-support/agent-work";
import { result } from "../test-support/api";
import { appOrigin } from "../test-support/environment";
import { test } from "../test-support/fixtures";
import { expect } from "@playwright/test";

test("MCP uploads larger than the ordinary JSON limit can be published and downloaded", async ({
  actors,
  workspace,
}) => {
  const [owner] = await workspace(actors.owner);
  const request = owner.request;
  const installationId = crypto.randomUUID();
  await registerDevice(request, installationId);
  const headers = { origin: appOrigin, "x-substrate-installation": installationId };
  const agent = await result<{ id: string }>(
    await request.post("/api/v1/agents/actors/save", {
      headers,
      data: { name: "Files", instructions: "Help", harness: "opencode", enabled: true },
    }),
  );
  const dm = await result<{ id: string }>(
    await request.post("/api/v1/messaging/conversations", {
      headers,
      data: { organizationId: owner.organizationId, kind: "agent_dm", agentIds: [agent.id] },
    }),
  );
  expect(
    (
      await request.post("/api/v1/messaging/messages", {
        headers,
        data: {
          organizationId: owner.organizationId,
          conversationId: dm.id,
          body: "Make a report",
        },
      })
    ).ok(),
  ).toBe(true);
  const home = host(request, owner.organizationId, installationId);
  const claimed = await claimOne(home);
  expect(
    (await home(`host/turns/${claimed.turn.id}/start`, { attempt: claimed.turn.attempt })).ok(),
  ).toBe(true);
  const turn = { turnId: claimed.turn.id, attempt: claimed.turn.attempt };
  const call = (tool: ServerToolName, input: JsonObject) =>
    request.post("/api/v1/mcp/call", {
      headers,
      data: { organizationId: owner.organizationId, agentId: agent.id, turn, tool, input },
    });
  const bytes = Buffer.alloc(5 * 1024 * 1024, 42);
  const uploadInput = {
    requestId: crypto.randomUUID(),
    filename: "report.bin",
    contentType: "application/octet-stream",
    data: bytes.toString("base64"),
  };
  const uploaded = mcpTools.upload_file.output.parse(
    await result(await call("upload_file", uploadInput)),
  );
  const replyInput = { requestId: crypto.randomUUID(), body: "", attachments: [uploaded.file] };
  const reply = mcpTools.reply.output.parse(await result(await call("reply", replyInput)));
  expect(await result(await call("reply", replyInput))).toEqual(reply);
  expect(reply.attachments.map((file) => file.filename)).toEqual(["report.bin"]);
  const downloaded = mcpTools.download_file.output.parse(
    await result(
      await call("download_file", {
        file: reply.attachments[0]!.file,
      }),
    ),
  );
  expect(Buffer.from(downloaded.data, "base64")).toEqual(bytes);
});
