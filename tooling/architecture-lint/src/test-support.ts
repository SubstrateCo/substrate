import type { ArchitectureConfig } from "./layers/config.ts";
import { layerModel } from "./layers/model.ts";
import { createRuleTester } from "./rule-tester.ts";
import { join, resolve } from "node:path";

export const ruleTester = createRuleTester("ts");

export const root = resolve("/fixture-repo");
export const at = (file: string) => join(root, file);

export const fixtureConfig: ArchitectureConfig = {
  include: ["src/**", "db/**"],
  layers: [
    { name: "route", files: ["src/**/routes.ts"] },
    { name: "service", files: ["src/**"] },
    { name: "contracts", files: ["db/contracts/**"], mayImport: [] },
    { name: "database", files: ["db/**"], specifiers: ["^@acme/db"], mayImport: ["contracts"] },
  ],
  rules: [],
};

export function fixtureModel(config: ArchitectureConfig, files: string[] = []) {
  const existing = new Set(files.map(at));
  return layerModel(config, {
    root,
    isFile: (path) => existing.has(path),
    workspacePackages: new Set(["@acme/shared"]),
  });
}
