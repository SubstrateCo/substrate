import { expect, test } from "bun:test";
import { YAML } from "bun";
import { z } from "zod";

const workflowSchema = z.object({
  jobs: z.record(
    z.string(),
    z.object({
      steps: z.array(
        z.object({
          name: z.string().optional(),
          uses: z.string().optional(),
          with: z.record(z.string(), z.unknown()).optional(),
          run: z.string().optional(),
        }),
      ),
    }),
  ),
});

test("release scripts use the trusted dispatch revision even when the prepared source differs", async () => {
  const workflow = workflowSchema.parse(
    YAML.parse(
      await Bun.file(new URL("../.github/workflows/desktop-release.yml", import.meta.url)).text(),
    ),
  );
  const checkouts = Object.fromEntries(
    Object.entries(workflow.jobs).map(([job, value]) => [
      job,
      value.steps.find((step) => step.uses?.startsWith("actions/checkout@"))?.with?.ref,
    ]),
  );
  const dispatch = "a".repeat(40);
  const prepared = "b".repeat(40);
  const revisions = new Map([
    ["${{ github.sha }}", dispatch],
    ["${{ needs.source.outputs.sha }}", prepared],
  ]);
  // Different fixture scripts make accidental execution of the prepared finalizer observable.
  const scripts = new Map([
    [dispatch, { prepare: () => prepared, finalize: () => "trusted finalizer" }],
    [prepared, { prepare: () => "wrong source", finalize: () => "untrusted finalizer" }],
  ]);
  const source = scripts.get(revisions.get(String(checkouts.source)) ?? "");
  const publish = scripts.get(revisions.get(String(checkouts.publish)) ?? "");
  expect(source?.prepare()).toBe(prepared);
  expect(publish?.finalize()).toBe("trusted finalizer");
  expect(revisions.get(String(checkouts.validate))).toBe(prepared);
  expect(revisions.get(String(checkouts.package))).toBe(prepared);
  expect(workflow.jobs.source?.steps[0]?.run).toContain('"$GITHUB_REF" != "refs/heads/main"');
});
