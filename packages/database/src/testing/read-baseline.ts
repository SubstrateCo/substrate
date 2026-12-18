import { expect } from "bun:test";

// Local PostgreSQL, Bun 1.4.4, 0d8fa56e3. Warm p50/p95 in milliseconds.
// Compare paired runs on the same host before attributing a difference to code.
const reference = {
  "contact profile": [1.13, 1.504],
  "contact detail, one email": [1.875, 2.295],
  "contact list, 100 contacts": [1.501, 1.715],
  "contact search, 1000 contacts + 50000 tasks": [5.739, 6.064],
  "deal list, 20 deals": [2.432, 4.037],
  "pipeline board, 250 visible of 300 deals": [2.969, 4.164],
  "link summary, 1 record": [3.678, 5.566],
  "link summary, 4 records": [3.391, 6.013],
  "thread preview, 60 replies": [10.615, 12.904],
  "feed, one task notification": [3.469, 4.606],
  "feed, 100 notifications for one task": [5.423, 7.158],
  "account attention, 4096 notifications": [19.737, 24.646],
  "needs you, 100 turns and 100 large items": [7.338, 11.211],
  "project detail, 3 tasks + 1000 unrelated": [19.996, 22.693],
  "project detail, 3 tasks + 3000 unrelated": [20.11, 23.577],
  "table page, 25 of 1000 rows": [7.469, 9.961],
  "table cursor page, 25 after 825 of 1000 rows": [8.603, 12.802],
  "folder listing, 500 unrelated folders": [4.415, 5.204],
  "activity, 50 of 200 updates": [2.941, 5.22],
  "activity, 50 of 2000 updates": [6.738, 8.013],
} as const;

// Run with DATABASE_BASELINES=1 and TEST_DATABASE_SHARDS=1:
// bun run test --filter=@substrate/database --env-mode=loose --force --output-logs=full
// Measure the complete repository call, including pool waits and overlapping reads.
export async function readBaseline<T>(
  scenario: keyof typeof reference,
  read: () => Promise<T>,
  expected: Awaited<T>,
) {
  if (process.env.DATABASE_BASELINES !== "1") return;
  if (process.env.TEST_DATABASE_SHARDS !== "1")
    throw new Error("Run baselines with TEST_DATABASE_SHARDS=1");
  const samples: number[] = [];
  for (let i = 0; i < 65; i++) {
    const start = performance.now();
    const result = await read();
    const elapsed = performance.now() - start;
    expect(result).toEqual(expected);
    if (i >= 5) samples.push(elapsed);
  }
  samples.sort((a, b) => a - b);
  const percentile = (p: number) => Number(samples[Math.ceil(p * samples.length) - 1]!.toFixed(3));
  const [p50Ms, p95Ms] = reference[scenario];
  console.log(
    JSON.stringify({
      scenario,
      warmReads: samples.length,
      baseline: { p50Ms, p95Ms },
      current: { p50Ms: percentile(0.5), p95Ms: percentile(0.95) },
    }),
  );
}
