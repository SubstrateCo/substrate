import { mainInitialChunks } from "./main-initial-chunks";
import { expect, test } from "bun:test";

test("only main static imports are grouped, including cycles but not lazy or auxiliary modules", () => {
  const chunks = mainInitialChunks("main\\entry", ["overlay", "preview"]);
  const imports = new Map([
    ["main/entry", ["cycle", "overlay-shared", "preview-shared"]],
    ["cycle", ["main/entry"]],
    ["overlay", ["overlay-shared"]],
    ["preview", ["preview-shared"]],
    ["lazy", ["lazy-only"]],
  ]);
  const context = {
    getModuleInfo: (id: string) => ({
      importedIds: imports.get(id) ?? [],
      dynamicallyImportedIds: id === "main/entry" ? ["lazy"] : [],
    }),
  };
  const candidates = [...imports.keys(), "overlay-shared", "preview-shared", "lazy-only"];
  expect(candidates.filter((id) => chunks.name(id, context) === "main-initial")).toEqual([
    "main/entry",
    "cycle",
  ]);
});

test("buildStart updates membership when a main dependency becomes shared", () => {
  const chunks = mainInitialChunks("main", ["preview"]);
  const imports = new Map([
    ["main", ["changing-owner"]],
    ["preview", []],
  ]);
  const context = {
    getModuleInfo: (id: string) => ({ importedIds: imports.get(id) ?? [] }),
  };
  chunks.buildStart();
  expect(chunks.name("changing-owner", context)).toBe("main-initial");

  imports.set("preview", ["changing-owner"]);
  imports.set("main", ["changing-owner", "new-main-only"]);
  chunks.buildStart();
  expect(chunks.name("changing-owner", context)).toBeUndefined();
  expect(chunks.name("new-main-only", context)).toBe("main-initial");
});
