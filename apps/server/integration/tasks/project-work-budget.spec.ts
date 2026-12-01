import { result, tasks } from "../test-support/api";
import { test } from "../test-support/fixtures";
import { expect } from "@playwright/test";

test("a project read stays within its database-query and decoded-body budgets", async ({
  actors,
  workspace,
}, testInfo) => {
  const [owner] = await workspace(actors.owner);
  const projectId = await tasks.create(owner, { action: "createProject", name: "Work budget" });
  const taskId = await tasks.create(owner, {
    action: "createTask",
    projectEntityId: projectId,
    title: "Measured task",
  });
  const samples = [];
  for (const phase of ["first-read", "repeat-read"]) {
    const response = await tasks.project(owner, projectId);
    const project = await result<{ tasks: { entityId: string; title: string }[] }>(response);
    expect(project.tasks).toContainEqual(expect.objectContaining({ entityId: taskId }));
    const headers = response.headers();
    expect(headers["x-substrate-db-statements"], "The server enables work measurement").toMatch(
      /^\d+$/,
    );
    const sample = {
      phase,
      // The header says statements; the driver reports one query
      // trace per send/completion, not individual SQL in batches or retries.
      databaseQueries: Number(headers["x-substrate-db-statements"]),
      databaseDurationMs: Number(headers["x-substrate-db-duration-ms"]),
      serverDurationMs: Number(headers["x-substrate-server-duration-ms"]),
      // APIResponse.body() is decoded by Playwright. This is not wire bytes.
      decodedResponseBodyBytes: (await response.body()).byteLength,
    };
    samples.push(sample);
    expect(sample.databaseQueries).toBeGreaterThan(0);
    // Measured baseline: 2 queries and 934 decoded bytes. Allow scope-cache
    // misses and small contract additions, not unbounded per-record queries.
    expect(sample.databaseQueries).toBeLessThanOrEqual(4);
    expect(sample.decodedResponseBodyBytes).toBeGreaterThan(0);
    expect(sample.decodedResponseBodyBytes).toBeLessThanOrEqual(2_048);
  }
  await testInfo.attach("project-read-work", {
    body: JSON.stringify(
      {
        samples,
        limitations:
          "Driver query counts include transaction control, not individual batch statements or retries. " +
          "DB duration is client-observed, not scans or lock time. Body bytes are decoded, not wire bytes.",
      },
      null,
      2,
    ),
    contentType: "application/json",
  });
});
