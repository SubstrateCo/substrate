import type { Attachment } from "@substrate/contracts/files/attachments";
import type { LibraryRecord } from "@substrate/contracts/files/library";

import { result, rejected, tasks } from "../test-support/api";
import { appOrigin } from "../test-support/environment";
import { complete, createUpload, putBytes, root } from "../test-support/files";
import { test } from "../test-support/fixtures";
import { expect } from "@playwright/test";

type PlaybackTarget =
  | { organizationId: string; recordId: string }
  | { organizationId: string; attachmentId: string }
  | { organizationId: string; conversationId: string; messageId: string; attachmentId: string };

for (const contentType of ["audio/mpeg", "video/mp4"]) {
  for (const source of ["library", "record", "message"] as const) {
    test(`${source} ${contentType} seeks enforce source access even after removal`, async ({
      actors,
      request: anonymous,
      workspace,
    }) => {
      const [owner, member] = await workspace(actors.owner, actors.member);
      const bytes = Buffer.from("0123456789");
      const upload = await createUpload(owner, "file", "private-media", contentType, bytes);
      await putBytes(anonymous, upload, bytes);
      const { fileId } = await result<{ fileId: string }>(await complete(owner, upload));
      const organizationId = owner.organizationId;
      const headers = { origin: appOrigin };
      let path: string;
      let params: PlaybackTarget;
      let remove: () => Promise<void>;
      if (source === "library") {
        const saved = await result<LibraryRecord>(
          await owner.request.post("/api/v1/file-library/save", {
            headers,
            data: {
              organizationId,
              requestId: crypto.randomUUID(),
              file: { type: "uploaded_file", fileId },
            },
          }),
        );
        path = "/api/v1/file-library/playback";
        params = { organizationId, recordId: saved.entityId };
        remove = async () => {
          await result(
            await owner.request.post("/api/v1/file-library/delete", {
              headers,
              data: params,
            }),
          );
        };
      } else if (source === "record") {
        const projectEntityId = await tasks.create(owner, {
          action: "createProject",
          name: "Media",
        });
        const entityId = await tasks.create(owner, {
          action: "createTask",
          projectEntityId,
          title: "Private media",
        });
        const record = `${root}/attachments/records/${entityId}`;
        await result(
          await owner.request.post(record, {
            headers,
            data: { organizationId, attachmentFileIds: [fileId] },
          }),
        );
        const [attachment] = await result<Attachment[]>(
          await owner.request.get(record, { params: { organizationId } }),
        );
        path = `${record}/playback`;
        params = { organizationId, attachmentId: attachment!.id };
        remove = async () => {
          await result(await owner.request.delete(record, { headers, data: params }));
        };
      } else {
        const conversation = await result<{ id: string }>(
          await owner.request.post("/api/v1/messaging/conversations", {
            headers,
            data: { organizationId, kind: "channel", name: "private-media", private: true },
          }),
        );
        const message = await result<{ id: string; attachments: Attachment[] }>(
          await owner.request.post("/api/v1/messaging/messages", {
            headers,
            data: {
              organizationId,
              conversationId: conversation.id,
              requestId: crypto.randomUUID(),
              body: "",
              attachmentFileIds: [fileId],
            },
          }),
        );
        path = `${root}/attachments/messages/playback`;
        params = {
          organizationId,
          conversationId: conversation.id,
          messageId: message.id,
          attachmentId: message.attachments[0]!.id,
        };
        remove = async () => {
          await result(
            await owner.request.post("/api/v1/messaging/messages/delete", {
              headers,
              data: { organizationId, messageId: message.id },
            }),
          );
        };
      }
      const response = await owner.request.get(path, {
        params,
        headers: { Range: "bytes=3-5" },
      });
      expect(response.status()).toBe(206);
      expect(response.headers()).toMatchObject({
        "content-type": contentType,
        "content-range": "bytes 3-5/10",
        "content-length": "3",
        "content-disposition": "inline",
        "accept-ranges": "bytes",
        "cache-control": "private, no-store",
        "x-content-type-options": "nosniff",
      });
      expect(await response.body()).toEqual(bytes.subarray(3, 6));
      const head = await owner.request.head(path, { params });
      expect(head.status()).toBe(200);
      expect(head.headers()["content-length"]).toBe("10");
      const invalid = await owner.request.get(path, { params, headers: { Range: "bytes=10-" } });
      expect(invalid.status()).toBe(416);
      expect(invalid.headers()["content-range"]).toBe("bytes */10");
      for (const [client, query, status] of [
        [anonymous, params, 401],
        [member.request, params, 404],
        [
          actors.outsider.request,
          { ...params, organizationId: actors.outsider.organizationId },
          404,
        ],
      ] as const) {
        const denied = await client.get(path, { params: query, headers: { Range: "bytes=10-" } });
        expect(denied.status()).toBe(status);
        expect(denied.headers()["content-range"]).toBeUndefined();
        await rejected(denied, ["private-media", contentType]);
      }
      if (source === "library") {
        const access = await result<{ people: { entityId: string; name: string }[] }>(
          await owner.request.get("/api/v1/file-library/access", { params }),
        );
        const person = access.people.find((person) => person.name === member.name)!;
        for (const level of ["view", null]) {
          await result(
            await owner.request.post("/api/v1/file-library/share", {
              headers,
              data: { ...params, actorEntityId: person.entityId, level },
            }),
          );
          const seek = await member.request.get(path, { params, headers: { Range: "bytes=7-9" } });
          expect(seek.status()).toBe(level ? 206 : 404);
          if (level) expect(await seek.body()).toEqual(bytes.subarray(7));
          else await rejected(seek, ["private-media", contentType]);
        }
      }
      await remove();
      const removed = await owner.request.get(path, { params, headers: { Range: "bytes=0-1" } });
      expect(removed.status()).toBe(404);
      await rejected(removed, ["private-media", contentType]);
    });
  }
}
