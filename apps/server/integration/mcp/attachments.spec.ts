import { mcpTools } from "@substrate/contracts/agent-tools/tools";

import { result } from "../test-support/api";
import { test } from "../test-support/fixtures";
import { startToolCall } from "./turn";
import { expect } from "@playwright/test";

test("MCP uploads larger than the ordinary JSON limit can be published and downloaded", async ({
  actors,
  workspace,
}) => {
  const [owner] = await workspace(actors.owner);
  const call = await startToolCall(owner, "Make a report");
  const bytes = Buffer.alloc(5 * 1024 * 1024, 42);
  const uploadInput = {
    requestId: crypto.randomUUID(),
    files: ["report.bin", "second.bin"].map((filename) => ({
      filename,
      contentType: "application/octet-stream",
      data: bytes.toString("base64"),
    })),
  };
  const uploaded = mcpTools.upload_file.output.parse(
    await result(await call("upload_file", uploadInput)),
  );
  const replyInput = {
    requestId: crypto.randomUUID(),
    body: "",
    attachments: uploaded.files.map((file) => file.file),
  };
  const reply = mcpTools.reply.output.parse(await result(await call("reply", replyInput)));
  expect(await result(await call("reply", replyInput))).toEqual(reply);
  expect(reply.attachments.map((file) => file.filename)).toEqual(["report.bin", "second.bin"]);
  const downloaded = mcpTools.download_file.output.parse(
    await result(
      await call("download_file", {
        file: reply.attachments[0]!.file,
      }),
    ),
  );
  expect(Buffer.from(downloaded.data, "base64")).toEqual(bytes);
});
