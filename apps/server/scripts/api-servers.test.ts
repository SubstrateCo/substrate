import { integrationDatabaseURL } from "../integration/test-support/database";
import { missingMigrationTable, needsTestMigration, validateStackOrigins } from "./api-servers";
import { expect, test } from "bun:test";

test("both origins must be valid before a stack can reset its database", () => {
  const valid = ["http://localhost:3201"];
  validateStackOrigins(valid, ["http://localhost:3202"]);
  for (const bad of [["broken"], ["file:///tmp"], ["https://example.test/path"], []]) {
    expect(() => validateStackOrigins(valid, bad)).toThrow("one origin");
    expect(() => validateStackOrigins(bad, valid)).toThrow("one origin");
  }
});

test("test setup rejects databases ahead of the checkout before resetting fixtures", () => {
  expect(() => needsTestMigration(122, 119)).toThrow("Use a fresh test database");
  expect(needsTestMigration(119, 119)).toBe(false);
  expect(needsTestMigration(118, 119)).toBe(true);
});

test("migration fallback is limited to absent schemas and relations", () => {
  for (const code of ["3F000", "42P01", "42501", "08006"]) {
    const cause = Object.assign(new Error("postgres"), { code });
    expect(missingMigrationTable(new Error("query", { cause }))).toBe(
      ["3F000", "42P01"].includes(code),
    );
  }
  expect(missingMigrationTable(new SyntaxError("bad journal"))).toBe(false);
});

test("direct fixture writes require a disposable PostgreSQL target", () => {
  const target = "postgres://localhost/integration_e2e_test";
  expect(integrationDatabaseURL(target)).toBe(target);
  for (const bad of ["", "postgres://localhost/main", "https://localhost/main_e2e_test"])
    expect(() => integrationDatabaseURL(bad)).toThrow("dedicated integration database");
});
