import { fileLibraryTools } from "./file-library.ts";
import { expect, test } from "bun:test";

const requestId = "10000000-0000-4000-8000-000000000001";
const recordId = "10000000-0000-4000-8000-000000000002";

test("file writes reject mixed single and batch intents instead of dropping supplied fields", () => {
  const folder = fileLibraryTools.create_folders.input;
  expect(
    folder.safeParse({ requestId, name: "Single", records: [{ name: "Batch" }] }).success,
  ).toBe(false);
  const save = fileLibraryTools.create_files.input;
  expect(
    save.safeParse({
      requestId,
      overwrite: true,
      records: [{ file: { type: "file_record", recordId } }],
    }).success,
  ).toBe(false);
  const update = fileLibraryTools.update_file_records.input;
  expect(
    update.safeParse({
      requestId,
      parentFolderId: null,
      updates: [{ recordId, changes: { name: "Rename" } }],
    }).success,
  ).toBe(false);
});

test("every rename or move item must supply a change, while moves to root remain explicit", () => {
  const update = fileLibraryTools.update_file_records.input;
  const invalid = update.safeParse({
    requestId,
    updates: [
      { recordId, changes: { name: "First" } },
      { recordId: "10000000-0000-4000-8000-000000000003", changes: { confirmAccessChange: true } },
    ],
  });
  expect(invalid.success).toBe(false);
  if (!invalid.success) {
    expect(invalid.error.issues).toContainEqual(
      expect.objectContaining({
        path: ["updates", 1, "changes"],
        message: "Set name, parentFolderId or labelIds in changes.",
      }),
    );
  }
  expect(
    update.safeParse({
      requestId,
      updates: [{ recordId, changes: { parentFolderId: null, confirmAccessChange: true } }],
    }).success,
  ).toBe(true);
});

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
