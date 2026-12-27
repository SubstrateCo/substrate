import type {
  FullConfig,
  FullResult,
  Reporter,
  TestCase,
  TestResult,
} from "@playwright/test/reporter";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

type TracedTest = Pick<TestCase, "id" | "expectedStatus"> & { location: { file: string } };

interface SpecSummary {
  pending: Set<string>;
  passed: boolean;
  tests: number;
  assets: Set<string>;
  apiPrefixes: Set<string>;
}

const dependencies = z.object({
  assets: z.array(z.string().regex(/^assets\/.+/)),
  apiPrefixes: z.array(z.string().regex(/^[^/\s]+$/)),
});

export default class TimingReporter implements Reporter {
  private started = 0;
  private knownFailures = 0;
  private readonly e2eRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
  private readonly specs = new Map<string, SpecSummary>();

  private spec(file: string) {
    return `e2e/${relative(this.e2eRoot, file).replaceAll("\\", "/")}`;
  }

  onBegin(config: Pick<FullConfig, "forbidOnly">, suite: { allTests(): TracedTest[] }) {
    this.started = performance.now();
    if (!process.env.E2E_TRACE_DIR) return;
    for (const test of suite.allTests()) {
      const spec = this.spec(test.location.file);
      let summary = this.specs.get(spec);
      if (!summary) {
        summary = {
          pending: new Set(),
          passed: config.forbidOnly,
          tests: 0,
          assets: new Set(),
          apiPrefixes: new Set(),
        };
        this.specs.set(spec, summary);
      }
      summary.pending.add(test.id);
    }
  }

  onTestEnd(test: TracedTest, result: Pick<TestResult, "status" | "attachments">) {
    if (test.expectedStatus === "failed" && result.status === "failed") this.knownFailures++;
    if (!process.env.E2E_TRACE_DIR) return;
    const summary = this.specs.get(this.spec(test.location.file));
    if (!summary) return;
    summary.tests++;
    const traces = result.attachments.filter(({ name }) => name === "e2e-deps");
    const body = traces[0]?.body;
    const passed = result.status === "passed" && test.expectedStatus === "passed";
    const complete = summary.pending.delete(test.id) && traces.length === 1;
    if (!passed || !complete || !body) {
      summary.passed = false;
      return;
    }
    try {
      const parsed = dependencies.parse(JSON.parse(body.toString("utf8")));
      for (const asset of parsed.assets) summary.assets.add(asset);
      for (const prefix of parsed.apiPrefixes) summary.apiPrefixes.add(prefix);
    } catch {
      summary.passed = false;
    }
  }

  async onEnd(result: FullResult) {
    const seconds = (performance.now() - this.started) / 1000;
    console.log(
      `E2E execution: ${seconds.toFixed(1)}s (includes auth and fixtures; excludes service startup).`,
    );
    if (this.knownFailures)
      console.warn(
        `Known expected failures: ${this.knownFailures}. These workflows are not fixed.`,
      );
    if (seconds > 30) console.warn("E2E exceeded the 30s target.");
    if (process.env.E2E_TRACE_DIR) {
      mkdirSync(process.env.E2E_TRACE_DIR, { recursive: true });
      const payload = Object.fromEntries(
        [...this.specs.entries()].map(([spec, summary]) => [
          spec,
          {
            passed:
              result.status === "passed" &&
              summary.passed &&
              summary.pending.size === 0 &&
              summary.tests > 0,
            tests: summary.tests,
            assets: [...summary.assets].sort(),
            apiPrefixes: [...summary.apiPrefixes].sort(),
          },
        ]),
      );
      writeFileSync(
        join(process.env.E2E_TRACE_DIR, "results.json"),
        JSON.stringify(payload),
        "utf8",
      );
    }
    return { status: result.status };
  }
}
