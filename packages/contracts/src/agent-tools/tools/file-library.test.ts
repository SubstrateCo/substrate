import { fileLibraryTools } from "./file-library.ts";
import { expect, test } from "bun:test";

const requestId = "10000000-0000-4000-8000-000000000001";
const recordId = "10000000-0000-4000-8000-000000000002";

test("agents can clear saved file labels without renaming or moving, but cannot label folders on creation", () => {
  const changes = { labelIds: [] };
  const input = { requestId, updates: [{ recordId, changes }] };
  expect(
    fileLibraryTools.update_file_records.input.parse(input).updates?.[0]?.changes.labelIds,
  ).toEqual([]);
  const folder = { requestId, name: "Reports" };
  expect(fileLibraryTools.create_folders.input.safeParse(folder).success).toBe(true);
  expect(fileLibraryTools.create_folders.input.safeParse({ ...folder, ...changes }).success).toBe(
    false,
  );
});

test("shared file changes require a distinct target list and cannot mix update modes", () => {
  const update = fileLibraryTools.update_file_records.input;
  expect(
    update.safeParse({ requestId, recordIds: [recordId], changes: { parentFolderId: null } })
      .success,
  ).toBe(true);
  for (const input of [
    { recordIds: [recordId] },
    { changes: { name: "Rename" } },
    { recordIds: [recordId, recordId], changes: { name: "Rename" } },
    { recordId, recordIds: [recordId], changes: { name: "Rename" } },
    {
      recordIds: [recordId],
      changes: { name: "Rename" },
      updates: [{ recordId, changes: { name: "Other" } }],
    },
  ])
    expect(update.safeParse({ requestId, ...input }).success).toBe(false);
});
