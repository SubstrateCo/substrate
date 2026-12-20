import type { Attachment } from "@substrate/contracts/files/attachments";
import type { CompletedUpload } from "@substrate/contracts/files/input";
import type { Transcription } from "@substrate/contracts/files/transcription";

import { result } from "../test-support/api";
import { appOrigin } from "../test-support/environment";
import { complete, createUpload, putBytes, root } from "../test-support/files";
import { test } from "../test-support/fixtures";
import { expect } from "@playwright/test";
import { randomUUID } from "node:crypto";

test("audio transcription checks origins, workspace access, provider input and completion ownership", async ({
  actors: { owner, outsider },
  request: anonymous,
}) => {
  const organizationId = owner.organizationId;
  const conversation = await result<{ id: string }>(
    await owner.request.post("/api/v1/messaging/conversations", {
      headers: { origin: appOrigin },
      data: { organizationId, kind: "channel", name: "Voice notes", private: true },
    }),
  );
  const bytes = Buffer.from("audio fixture");
  const upload = await createUpload(owner, "file", "private.wav", "audio/wav", bytes);
  await putBytes(anonymous, upload, bytes);
  const { fileId } = await result<CompletedUpload>(await complete(owner, upload));
  const message = await result<{ id: string; attachments: Attachment[] }>(
    await owner.request.post("/api/v1/messaging/messages", {
      headers: { origin: appOrigin },
      data: {
        organizationId,
        conversationId: conversation.id,
        body: "",
        attachmentFileIds: [fileId],
        requestId: randomUUID(),
      },
    }),
  );
  const data = {
    organizationId,
    conversationId: conversation.id,
    messageId: message.id,
    attachmentId: message.attachments[0]!.id,
    provider: "hex",
    requestId: randomUUID(),
  };
  const url = `${root}/attachments/messages/transcription`;
  expect((await anonymous.post(url, { headers: { origin: appOrigin }, data })).status()).toBe(401);
  expect(
    (
      await owner.request.post(url, { headers: { origin: "https://untrusted.example.test" }, data })
    ).status(),
  ).toBe(403);
  expect(
    (
      await owner.request.post(url, {
        headers: { origin: appOrigin },
        data: { ...data, provider: "unsupported" },
      })
    ).status(),
  ).toBe(400);
  expect(
    (
      await outsider.request.post(url, {
        headers: { origin: appOrigin },
        data: { ...data, organizationId: outsider.organizationId },
      })
    ).status(),
  ).toBe(404);
  const started = await result<{ started: boolean; transcription: Transcription }>(
    await owner.request.post(url, { headers: { origin: appOrigin }, data }),
  );
  expect(started.started).toBe(true);
  const finish = {
    organizationId,
    conversationId: conversation.id,
    messageId: message.id,
    attachmentId: data.attachmentId,
    requestId: data.requestId,
    text: "Private transcript",
  };
  expect(
    (
      await owner.request.put(url, {
        headers: { origin: appOrigin },
        data: { ...finish, requestId: randomUUID() },
      })
    ).status(),
  ).toBe(409);
  const saved = await result<Transcription>(
    await owner.request.put(url, { headers: { origin: appOrigin }, data: finish }),
  );
  expect(saved).toMatchObject({ status: "completed", text: "Private transcript", provider: "hex" });
});
