import type {
  Attachment,
  messageAttachmentRequest,
  recordAttachmentRequest,
} from "@substrate/contracts/files/attachments";
import type { CompletedUpload } from "@substrate/contracts/files/input";

import { rejected, result, tasks } from "../test-support/api";
import { appOrigin } from "../test-support/environment";
import { complete, createUpload, putBytes, root } from "../test-support/files";
import { test } from "../test-support/fixtures";
import { expect } from "@playwright/test";
import { randomUUID } from "node:crypto";
import type { z } from "zod";

test("Markdown previews keep record and message access boundaries and disappear after removal", async ({
  actors: { owner, outsider },
  request: anonymous,
}) => {
  const project = await result<{ id: string }>(
    await tasks.write(owner, { action: "createProject", name: "Markdown" }),
  );
  const task = await result<{ id: string }>(
    await tasks.write(owner, {
      action: "createTask",
      projectEntityId: project.id,
      title: "Private notes",
    }),
  );
  const channel = await result<{ id: string }>(
    await owner.request.post("/api/v1/messaging/conversations", {
      headers: { origin: appOrigin },
      data: {
        organizationId: owner.organizationId,
        kind: "channel",
        name: "private-notes",
        private: true,
      },
    }),
  );
  const text = "# Private plan\n\nFor authorized readers only.";
  const bytes = Buffer.from(text);
  for (const kind of ["record", "message"] as const) {
    const upload = await createUpload(
      owner,
      "file",
      "private.md",
      "application/octet-stream",
      bytes,
    );
    await putBytes(anonymous, upload, bytes);
    const { fileId } = await result<CompletedUpload>(await complete(owner, upload));
    let attachment: Attachment;
    let endpoint: string;
    let params: z.input<typeof recordAttachmentRequest> | z.input<typeof messageAttachmentRequest>;
    const record = `${root}/attachments/records/${task.id}`;
    if (kind === "record") {
      await result(
        await owner.request.post(record, {
          headers: { origin: appOrigin },
          data: { organizationId: owner.organizationId, attachmentFileIds: [fileId] },
        }),
      );
      const attachments = await result<Attachment[]>(
        await owner.request.get(record, {
          params: { organizationId: owner.organizationId },
        }),
      );
      attachment = attachments[0]!;
      endpoint = `${record}/text-preview`;
      params = { organizationId: owner.organizationId, attachmentId: attachment.id };
    } else {
      const sent = await result<{ id: string; attachments: Attachment[] }>(
        await owner.request.post("/api/v1/messaging/messages", {
          headers: { origin: appOrigin },
          data: {
            organizationId: owner.organizationId,
            conversationId: channel.id,
            body: "",
            attachmentFileIds: [fileId],
            requestId: randomUUID(),
          },
        }),
      );
      attachment = sent.attachments[0]!;
      endpoint = `${root}/attachments/messages/text-preview`;
      params = {
        organizationId: owner.organizationId,
        attachmentId: attachment.id,
        conversationId: channel.id,
        messageId: sent.id,
      };
    }
    const preview = await owner.request.get(endpoint, { params });
    expect(await result(preview)).toMatchObject({ text, truncated: false });
    expect(preview.headers()["cache-control"]).toContain("no-store");
    expect((await anonymous.get(endpoint, { params })).status()).toBe(401);
    const denied = await outsider.request.get(endpoint, {
      params: { ...params, organizationId: outsider.organizationId },
    });
    expect(denied.status()).toBe(404);
    await rejected(denied, ["Private plan", "private.md"]);
    if (kind === "record") {
      await result(
        await owner.request.delete(record, { headers: { origin: appOrigin }, data: params }),
      );
      expect((await owner.request.get(endpoint, { params })).status()).toBe(404);
    }
  }
});
