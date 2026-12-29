import {
  assertIsolatedWorker,
  loadRuns,
  prepareRunDirectory,
  resolveBatchOptions,
} from "./batch.ts";
import { afterEach, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const tempRoots: string[] = [];

test("private workers reject an environment flag or a container marker alone", () => {
  expect(() => assertIsolatedWorker({}, false)).toThrow("Use bun run evals guidance");
  expect(() => assertIsolatedWorker({ EVALS_ISOLATED: "1" }, false)).toThrow("inside a container");
  expect(() => assertIsolatedWorker({}, true)).toThrow("EVALS_ISOLATED=1");
  expect(() => assertIsolatedWorker({ EVALS_ISOLATED: "1" }, true)).not.toThrow();
});

afterEach(async () => {
  for (const directory of tempRoots.splice(0))
    await rm(directory, { recursive: true, force: true });
});

test("resolveBatchOptions validates labels, counts, and unique models", () => {
  const options = resolveBatchOptions(
    {
      label: "check-1",
      models: "sonnet,opus",
      repeat: "2",
      concurrency: "3",
      compare: "baseline",
    },
    "/tmp/evals",
  );
  expect(options).toMatchObject({
    label: "check-1",
    compare: "baseline",
    repeat: 2,
    concurrency: 3,
    out: join("/tmp/evals", "check-1"),
  });
  expect(options.picked.map((target) => target.label)).toEqual(["sonnet", "opus"]);

  expect(() =>
    resolveBatchOptions({
      label: "dup-models",
      models: "sonnet,sonnet",
      repeat: "1",
      concurrency: "1",
    }),
  ).toThrow("Choose each model only once.");
});

test("prepareRunDirectory refuses to overwrite an existing label and loadRuns sorts files", async () => {
  const root = await mkdtemp(join(tmpdir(), "eval-batch-"));
  tempRoots.push(root);
  const out = join(root, "fresh-run");

  await prepareRunDirectory(out, "fresh-run");
  let duplicate: unknown;
  try {
    await prepareRunDirectory(out, "fresh-run");
  } catch (error) {
    duplicate = error;
  }
  expect(duplicate).toBeInstanceOf(Error);
  expect(duplicate instanceof Error ? duplicate.message : "").toContain(
    "Run label fresh-run already exists.",
  );

  await writeFile(join(out, "runs", "b.sonnet.0.json"), JSON.stringify({ id: "b" }));
  await writeFile(join(out, "runs", "a.sonnet.0.json"), JSON.stringify({ id: "a" }));

  expect(await loadRuns<{ id: string }>("fresh-run", root)).toEqual([{ id: "a" }, { id: "b" }]);
});
