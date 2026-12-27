import { loadRuns } from "./batch.ts";
import { comparisonMarkdown } from "./compare-report.ts";
import type { GradedRun } from "./report.ts";

const [label, before] = process.argv.slice(2);
if (!label) throw new Error("Usage: compare.ts <label> [earlier-label]");

const now = await loadRuns<GradedRun>(label);
const earlier = before ? { label: before, runs: await loadRuns<GradedRun>(before) } : undefined;
console.log(comparisonMarkdown(label, now, earlier));
