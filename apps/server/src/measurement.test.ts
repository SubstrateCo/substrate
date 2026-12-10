import { testDatabase } from "../../../packages/database/src/testing/database/connection";
import { appFixture, createClientApp } from "./test-support";
import { expect, test } from "bun:test";
import { sql } from "drizzle-orm";

test("work headers are absent unless measurement is enabled", async () => {
  const response = await createClientApp(appFixture()).request("/api/auth/session");
  expect(response.headers.has("X-Substrate-DB-Statements")).toBe(false);
  expect(response.headers.has("X-Substrate-DB-Duration-Ms")).toBe(false);
  expect(response.headers.has("X-Substrate-Server-Duration-Ms")).toBe(false);
});

test("enabled measurement includes auth database work in the response", async () => {
  const dependencies = appFixture();
  dependencies.auth.handler = async () => {
    await testDatabase.execute(sql`select 1`);
    return Response.json({ ok: true });
  };
  const response = await createClientApp({ ...dependencies, measureWork: true }).request(
    "/api/auth/session",
  );
  expect(response.headers.get("X-Substrate-DB-Statements")).toBe("1");
  expect(Number(response.headers.get("X-Substrate-DB-Duration-Ms"))).toBeGreaterThan(0);
  expect(Number(response.headers.get("X-Substrate-Server-Duration-Ms"))).toBeGreaterThan(0);
  expect(await response.json()).toEqual({ ok: true });
});

test("enabled measurement includes rejected requests and no-query responses", async () => {
  const response = await createClientApp({ ...appFixture(), measureWork: true }).request(
    "/api/v1/missing",
  );
  expect(response.status).toBe(404);
  expect(response.headers.get("X-Substrate-DB-Statements")).toBe("0");
  expect(response.headers.get("X-Substrate-DB-Duration-Ms")).toBe("0.000");
});
