import TimingReporter from "../e2e/test-support/measurement/timing-reporter";
import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("only complete passes with one valid trace per test certify a spec", async () => {
  const before = process.env.E2E_TRACE_DIR;
  const dir = mkdtempSync(join(tmpdir(), "spec-results-"));
  process.env.E2E_TRACE_DIR = dir;
  try {
    const reporter = new TimingReporter();
    const valid = '{"assets":["assets/main.js"],"apiPrefixes":["calendar"]}';
    const cases = [valid, "{", "{}", '{"assets":[1],"apiPrefixes":[]}', undefined, valid, valid];
    const tests = cases.map((_, i) => ({
      id: String(i),
      location: { file: join(import.meta.dir, `../e2e/${i}.spec.ts`) },
      expectedStatus: "passed" as const,
    }));
    reporter.onBegin({ forbidOnly: true }, { allTests: () => tests });
    for (const [i, body] of cases.entries()) {
      if (i === 6) continue;
      reporter.onTestEnd(tests[i]!, {
        status: i === 5 ? "skipped" : "passed",
        attachments: body
          ? [{ name: "e2e-deps", contentType: "application/json", body: Buffer.from(body) }]
          : [],
      });
    }
    await reporter.onEnd({ status: "passed", startTime: new Date(), duration: 0 });
    const results = JSON.parse(readFileSync(join(dir, "results.json"), "utf8"));
    for (const i of cases.keys()) expect(results[`e2e/${i}.spec.ts`].passed).toBe(i === 0);
  } finally {
    if (before === undefined) delete process.env.E2E_TRACE_DIR;
    else process.env.E2E_TRACE_DIR = before;
    rmSync(dir, { recursive: true, force: true });
  }
});
