import type { Attachment } from "@substrate/contracts/files/attachments";
import type { CompletedUpload } from "@substrate/contracts/files/input";

import { concurrently, rejected, result, tasks } from "../test-support/api";
import { appOrigin } from "../test-support/environment";
import { complete, createUpload, putBytes, root } from "../test-support/files";
import { test } from "../test-support/fixtures";
import { expect } from "@playwright/test";
import { randomUUID } from "node:crypto";

const origin = appOrigin;

test("record attachments enforce workspace, record, origin and download boundaries", async ({
  actors: { outsider: a, owner: b },
  request: anonymous,
}) => {
  const workspace = { id: b.organizationId };
  const foreign = { id: a.organizationId };
  const project = await result<{ id: string }>(
    await tasks.write(b, { action: "createProject", name: "Files" }),
  );
  const task = await result<{ id: string }>(
    await tasks.write(b, {
      action: "createTask",
      projectEntityId: project.id,
      title: "With attachments",
    }),
  );
  const bytes = Buffer.from("Private task attachment");
  const upload = await createUpload(b, "file", "private-task.txt", "text/plain", bytes);
  await putBytes(anonymous, upload, bytes);
  const { fileId } = await result<CompletedUpload>(await complete(b, upload));
  const target = { organizationId: workspace.id };
  const record = (entityId = task.id) => `${root}/attachments/records/${entityId}`;
  const attach = { ...target, attachmentFileIds: [fileId] };
  expect(
    (
      await b.request.post(record(), {
        headers: { origin: "https://untrusted.example.test" },
        data: attach,
      })
    ).status(),
  ).toBe(403);
  // A project is a container: its tasks take files, it does not.
  expect(
    (await b.request.post(record(project.id), { headers: { origin }, data: attach })).status(),
  ).toBe(404);
  await result(await b.request.post(record(), { headers: { origin }, data: attach }));
  const [attachment] = await result<Attachment[]>(
    await b.request.get(record(), { params: target }),
  );
  expect(attachment!.filename).toBe("private-task.txt");
  const params = { ...target, attachmentId: attachment!.id };
  await concurrently(
    async () => {
      const download = await b.request.get(`${record()}/content`, {
        params,
        maxRedirects: 0,
      });
      expect(download.status()).toBe(200);
      expect(download.headers()["cache-control"]).toContain("no-store");
      expect(await download.body()).toEqual(bytes);
      expect(download.headers()["content-disposition"]).toContain("attachment;");
      expect(download.headers()["content-type"]).toBe("application/octet-stream");
    },
    async () =>
      expect((await b.request.get(`${root}/${fileId}/content`, { maxRedirects: 0 })).status()).toBe(
        404,
      ),
    async () =>
      expect(
        (
          await a.request.get(record(), {
            params: { ...target, organizationId: foreign.id },
          })
        ).status(),
      ).toBe(404),
    async () =>
      expect(
        (await anonymous.get(`${record()}/content`, { params, maxRedirects: 0 })).status(),
      ).toBe(401),
    async () =>
      expect(
        (
          await b.request.get(`${record(randomUUID())}/content`, {
            params,
            maxRedirects: 0,
          })
        ).status(),
      ).toBe(404),
  );
  await rejected(
    await a.request.delete(record(), {
      headers: { origin },
      data: { ...params, organizationId: foreign.id },
    }),
    [attachment!.filename],
  );
  expect(await result<Attachment[]>(await b.request.get(record(), { params: target }))).toEqual([
    attachment!,
  ]);
  await result(await b.request.delete(record(), { headers: { origin }, data: params }));
  expect((await b.request.get(`${record()}/content`, { params, maxRedirects: 0 })).status()).toBe(
    404,
  );
});

test("message attachments publish only completed uploads and require conversation access", async ({
  actors: { outsider: a, owner: b },
  request: anonymous,
}) => {
  const workspace = { id: b.organizationId };
  const foreign = { id: a.organizationId };
  const conversation = await result<{ id: string }>(
    await b.request.post("/api/v1/messaging/conversations", {
      headers: { origin },
      data: { organizationId: workspace.id, kind: "channel", name: "private-files", private: true },
    }),
  );
  const upload = await createUpload(
    b,
    "file",
    "private-message.txt",
    "text/plain",
    Buffer.from("Message content"),
  );
  const data = {
    organizationId: workspace.id,
    conversationId: conversation.id,
    body: "",
    attachmentFileIds: [upload.uploadId],
    requestId: randomUUID(),
  };
  const send = () => b.request.post("/api/v1/messaging/messages", { headers: { origin }, data });
  expect((await send()).status()).toBe(404);
  await putBytes(anonymous, upload, Buffer.from("Message content"));
  await result<CompletedUpload>(await complete(b, upload));
  const sent = await result<{ id: string; attachments: Attachment[] }>(await send());
  expect(sent.attachments).toHaveLength(1);
  const params = {
    organizationId: workspace.id,
    conversationId: conversation.id,
    messageId: sent.id,
    attachmentId: sent.attachments[0]!.id,
  };
  const download = await b.request.get(`${root}/attachments/messages/content`, {
    params,
    maxRedirects: 0,
  });
  expect(download.status()).toBe(200);
  expect(download.headers()).toMatchObject({
    "cache-control": "private, no-store",
    "x-content-type-options": "nosniff",
    "content-disposition": `attachment; filename="download"; filename*=UTF-8''private-message.txt`,
  });
  expect(
    (await b.request.get(`${root}/${upload.uploadId}/content`, { maxRedirects: 0 })).status(),
  ).toBe(404);
  const denied = await a.request.get(`${root}/attachments/messages/content`, {
    params: { ...params, organizationId: foreign.id },
    maxRedirects: 0,
  });
  expect(denied.status()).toBe(404);
  await rejected(denied, ["private-message.txt", "Message content"]);
});
