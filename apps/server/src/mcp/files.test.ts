import type { ExternalToolOutput } from "@substrate/contracts/external-assistants/tools";

import {
  assistantDm,
  externalAssistant,
} from "../../../../packages/database/src/features/external-assistants/inbox/test-support";
import { storedFiles } from "../../../../packages/database/src/schema";
import { setupDatabase } from "../../../../packages/database/src/testing/database/database";
import { rejection } from "../../../../packages/database/src/testing/rejection";
import { createSharpImageCodec } from "../v1/files/images/image";
import { memoryStorage } from "../v1/mcp/test-support";
import { createExternalMcpService } from "./service";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();

/** Object storage whose signed URLs name their key, so a test can PUT as the assistant would. */
function signingStorage() {
  const storage = memoryStorage();
  return {
    ...storage,
    signUpload: async (key: string, contentType: string) => ({
      url: `https://storage.test/${key}`,
      headers: { "Content-Type": contentType },
    }),
    signDownload: async (key: string) => `https://storage.test/download/${key}`,
    /** The assistant's PUT to a signed upload URL. */
    putSigned(url: string, bytes: Uint8Array) {
      storage.objects.set(url.replace("https://storage.test/", ""), bytes);
    },
  };
}

async function fixture() {
  const storage = signingStorage();
  const service = createExternalMcpService({
    db: f.db,
    publish: async (committed) => committed.result,
    storage,
    images: createSharpImageCodec(),
    apiURL: "https://api.example.test",
  });
  const assistant = await externalAssistant(f);
  const call = <T>(name: string, input: Parameters<typeof service.execute>[2]) =>
    // SAFETY: each test names the tool whose output it reads.
    service.execute(assistant.identity, name, input) as Promise<T>;
  return { storage, assistant, call };
}

const bytes = new TextEncoder().encode("a,b\n1,2\n");
const declared = { fileName: "table.csv", contentType: "text/csv", byteSize: bytes.length };

test("an assistant PUTs to its signed URL, completes the upload, sends it and gets it back", async () => {
  const { storage, assistant, call } = await fixture();
  const dm = await assistantDm(f, assistant);
  const upload = await call<ExternalToolOutput<"create_upload">>("create_upload", {
    requestId: crypto.randomUUID(),
    ...declared,
  });
  storage.putSigned(upload.uploadUrl, bytes);
  const completion = { requestId: crypto.randomUUID(), uploadId: upload.uploadId };
  const file = await call<ExternalToolOutput<"complete_upload">>("complete_upload", completion);
  expect(file.file).toEqual({ type: "uploaded_file", fileId: upload.uploadId });
  const [stored] = await f.db.select().from(storedFiles).where(eq(storedFiles.id, upload.uploadId));
  expect(storage.writes).toEqual([stored!.objectKey]);
  // A retry stores nothing again and returns the same file.
  expect(await call("complete_upload", completion)).toEqual(file);
  expect(storage.writes).toEqual([stored!.objectKey]);
  expect(storage.objects.get(stored!.objectKey)).toEqual(bytes);
  const posted = await call<ExternalToolOutput<"reply">>("reply", {
    requestId: crypto.randomUUID(),
    to: { conversationId: dm.id },
    topLevel: true,
    body: "Here it is",
    attachments: [file.file],
  });
  expect(posted.attachments).toHaveLength(1);
  const beforeSigning = Date.now();
  const url = await call<ExternalToolOutput<"get_file_url">>("get_file_url", {
    file: posted.attachments[0]!.file,
  });
  expect(url.url).toBe(`https://storage.test/download/${stored!.objectKey}`);
  // The signed URL is as short-lived as people's downloads.
  const expiresAt = Date.parse(url.expiresAt);
  expect(expiresAt).toBeGreaterThanOrEqual(beforeSigning + 60_000);
  expect(expiresAt).toBeLessThanOrEqual(Date.now() + 60_000);
});

test("a completion refuses bytes that are missing or not the declared size, and stores nothing", async () => {
  const { storage, call } = await fixture();
  const upload = await call<ExternalToolOutput<"create_upload">>("create_upload", {
    requestId: crypto.randomUUID(),
    ...declared,
  });
  const complete = () =>
    call("complete_upload", { requestId: crypto.randomUUID(), uploadId: upload.uploadId });
  expect((await rejection(complete())).message).toBe("Upload has not finished. Try again.");
  storage.putSigned(upload.uploadUrl, bytes.subarray(1));
  expect((await rejection(complete())).message).toBe(
    "Uploaded size does not match the declared size.",
  );
  expect(await f.db.select().from(storedFiles)).toEqual([]);
});
