import { normalizeObjectPatch, objectProjection, prepareObjectPatch } from "../../core/objects";
import { fileFolders, libraryFiles } from "./library/library.schema";
import { fileObject } from "./objects";
import { expect, test } from "bun:test";

test("file and folder projections use their own structural foreign key", () => {
  for (const kind of ["file", "file_folder"] as const)
    expect(fileObject("org", kind).fields.parentFolderId.reference).toEqual({
      target: { type: "entities", types: ["file_folder"] },
      inverse: "contents",
    });
  expect(objectProjection(fileObject("org", "file"), ["parentFolderId"]).parentFolderId).toBe(
    libraryFiles.parentFolderEntityId,
  );
  expect(
    objectProjection(fileObject("org", "file_folder"), ["parentFolderId"]).parentFolderId,
  ).toBe(fileFolders.parentFolderEntityId);
});

test("renames normalize, omit unchanged writes and preserve native storage", () => {
  const definition = fileObject("org", "file");
  expect(
    prepareObjectPatch(definition, { name: "Report.txt" }, { name: " Report.txt " }).changes,
  ).toEqual([]);
  const rename = prepareObjectPatch(definition, { name: "Report.txt" }, { name: "Notes.txt" });
  expect(rename.partitions.get("header")).toEqual({ name: "Notes.txt" });
  expect(() => normalizeObjectPatch(definition, { name: "" })).toThrow();
  for (const key of ["parentFolderId", "storedFileId", "contentType", "size", "accessEntityId"])
    expect(() => normalizeObjectPatch(definition, { [key]: null })).toThrow();
});
