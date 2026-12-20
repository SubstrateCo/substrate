import {
  objectExtensionFields,
  objectExtensionReferences,
  objectExtensionSchemas,
  objectExtensionValues,
} from "./schema";
import { expect, test } from "bun:test";
import { getTableConfig } from "drizzle-orm/pg-core";

test("extension constraint names do not collide after PostgreSQL identifier truncation", () => {
  const tables = [
    objectExtensionSchemas,
    objectExtensionFields,
    objectExtensionValues,
    objectExtensionReferences,
  ];
  const names = tables.flatMap((table) => {
    const config = getTableConfig(table);
    return [
      ...config.primaryKeys.map((key) => key.getName()),
      ...config.foreignKeys.map((key) => key.getName()),
      ...config.uniqueConstraints.map((key) => key.getName()),
      ...config.checks.map((check) => check.name),
      ...config.indexes.map((index) => index.config.name!),
    ];
  });
  expect(names.filter((name) => new TextEncoder().encode(name).length > 63)).toEqual([]);
  expect(new Set(names).size).toBe(names.length);
});
