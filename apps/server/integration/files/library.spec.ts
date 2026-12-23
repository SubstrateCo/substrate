import type { LibraryRecord } from "@substrate/contracts/files/library";

import { concurrently, result, rejected } from "../test-support/api";
import { appOrigin } from "../test-support/environment";
import { createUpload, putBytes, complete } from "../test-support/files";
import { test, type Actor } from "../test-support/fixtures";
import { expect } from "@playwright/test";

const root = "/api/v1/file-library";
async function folder(actor: Actor, name: string, parentFolderId?: string) {
  return result<LibraryRecord>(
    await actor.request.post(`${root}/folders`, {
      headers: { origin: appOrigin },
      data: {
        organizationId: actor.organizationId,
        requestId: crypto.randomUUID(),
        name,
        parentFolderId,
      },
    }),
  );
}

test("saved files inherit folder access, retain upload privacy, and download under the current name", async ({
  actors,
  request,
  workspace,
}) => {
  const [owner, member] = await workspace(actors.owner, actors.member);
  const directory = await folder(owner, "Private meeting evidence");
  const bytes = Buffer.from("A private transcript that must not leak.");
  const upload = await createUpload(owner, "file", "transcript.txt", "text/plain", bytes);
  await putBytes(request, upload, bytes);
  const { fileId } = await result<{ fileId: string }>(await complete(owner, upload));
  const input = {
    organizationId: owner.organizationId,
    requestId: crypto.randomUUID(),
    file: { type: "uploaded_file", fileId },
    parentFolderId: directory.entityId,
  };
  const saved = await result<LibraryRecord>(
    await owner.request.post(`${root}/save`, { headers: { origin: appOrigin }, data: input }),
  );
  const replay = await result<LibraryRecord>(
    await owner.request.post(`${root}/save`, { headers: { origin: appOrigin }, data: input }),
  );
  expect(replay.entityId).toBe(saved.entityId);
  const params = { organizationId: owner.organizationId, recordId: saved.entityId };
  const [access] = await Promise.all([
    (async () =>
      result<{ people: { entityId: string; name: string }[] }>(
        await owner.request.get(`${root}/access`, {
          params: { organizationId: owner.organizationId, recordId: directory.entityId },
        }),
      ))(),
    concurrently(
      ...["record", "preview", "download"].flatMap((path) => [
        async () =>
          rejected(await member.request.get(`${root}/${path}`, { params, maxRedirects: 0 }), [
            "transcript.txt",
            bytes.toString(),
          ]),
      ]),
    ),
  ]);
  const person = access.people.find((person) => person.name === "member")!;
  const share = (level: "view" | null) =>
    owner.request.post(`${root}/share`, {
      headers: { origin: appOrigin },
      data: {
        organizationId: owner.organizationId,
        recordId: directory.entityId,
        actorEntityId: person.entityId,
        level,
      },
    });
  await result(await share("view"));
  const preview = await result<{ text: string }>(
    await member.request.get(`${root}/preview`, { params }),
  );
  expect(preview.text).toBe(bytes.toString());
  await result(
    await owner.request.post(`${root}/update`, {
      headers: { origin: appOrigin },
      data: {
        organizationId: owner.organizationId,
        requestId: crypto.randomUUID(),
        recordId: saved.entityId,
        name: "Product sync.txt",
      },
    }),
  );
  const download = await member.request.get(`${root}/download`, { params });
  expect(await download.body()).toEqual(bytes);
  expect(decodeURIComponent(download.headers()["content-disposition"]!)).toContain(
    "Product sync.txt",
  );
  await rejected(
    await member.request.post(`${root}/update`, {
      headers: { origin: appOrigin },
      data: {
        organizationId: owner.organizationId,
        requestId: crypto.randomUUID(),
        recordId: saved.entityId,
        name: "Not allowed.txt",
      },
    }),
  );
  await result(await share(null));
  for (const path of ["record", "preview", "download", "access"])
    await rejected(await member.request.get(`${root}/${path}`, { params, maxRedirects: 0 }), [
      "Product sync.txt",
      bytes.toString(),
    ]);
});

test("writes reject hostile origins and foreign parents without leaving partial records", async ({
  actors,
  workspace,
}) => {
  const [[owner], foreign] = await Promise.all([
    workspace(actors.owner),
    folder(actors.outsider, "Foreign private folder"),
  ]);
  const input = {
    organizationId: owner.organizationId,
    requestId: crypto.randomUUID(),
    name: "Should not exist",
  };
  await concurrently(
    async () =>
      expect(
        (
          await owner.request.post(`${root}/folders`, {
            headers: { origin: "https://evil.example" },
            data: input,
          })
        ).status(),
      ).toBe(403),
    async () =>
      rejected(
        await owner.request.post(`${root}/folders`, {
          headers: { origin: appOrigin },
          data: { ...input, requestId: crypto.randomUUID(), parentFolderId: foreign.entityId },
        }),
        [foreign.name],
      ),
  );
  const page = await result<{ items: LibraryRecord[] }>(
    await owner.request.get(root, {
      params: {
        organizationId: owner.organizationId,
        query: "Should not exist",
      },
    }),
  );
  expect(page.items).toEqual([]);
});
