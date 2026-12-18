import type { FullResult, Reporter, TestCase, TestResult } from "@playwright/test/reporter";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

interface SpecSummary {
  passed: boolean;
  tests: number;
  assets: Set<string>;
  apiPrefixes: Set<string>;
}

export default class TimingReporter implements Reporter {
  private started = 0;
  private knownFailures = 0;
  private readonly e2eRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
  private readonly specs = new Map<string, SpecSummary>();

  onBegin() {
    this.started = performance.now();
  }

  onTestEnd(test: TestCase, result: TestResult) {
    if (test.expectedStatus === "failed" && result.status === "failed") this.knownFailures++;
    if (!process.env.E2E_TRACE_DIR) return;
    const spec = `e2e/${relative(this.e2eRoot, test.location.file).replaceAll("\\", "/")}`;
    let summary = this.specs.get(spec);
    if (!summary) {
      summary = { passed: true, tests: 0, assets: new Set(), apiPrefixes: new Set() };
      this.specs.set(spec, summary);
    }
    summary.tests++;
    const ok = result.status === test.expectedStatus || result.status === "skipped";
    if (!ok) summary.passed = false;
    for (const attachment of result.attachments) {
      if (attachment.name !== "e2e-deps" || !attachment.body) continue;
      try {
        const parsed: { assets?: string[]; apiPrefixes?: string[] } = JSON.parse(
          attachment.body.toString("utf8"),
        );
        for (const asset of parsed.assets ?? []) summary.assets.add(asset);
        for (const prefix of parsed.apiPrefixes ?? []) summary.apiPrefixes.add(prefix);
      } catch {
        // Ignore malformed trace attachments.
      }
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
            passed: summary.passed && summary.tests > 0,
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
