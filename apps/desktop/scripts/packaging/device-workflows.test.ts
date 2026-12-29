import { expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { z } from "zod";

const workflow = z.object({
  on: z.strictObject({ workflow_dispatch: z.unknown() }),
  jobs: z.record(
    z.string(),
    z.object({
      strategy: z
        .object({
          matrix: z.object({
            include: z.array(
              z.object({
                target: z.string().optional(),
                "device-target": z.string().optional(),
              }),
            ),
          }),
        })
        .optional(),
      steps: z.array(z.object({ uses: z.string().optional() })).optional(),
    }),
  ),
});

for (const name of ["desktop-build", "desktop-release", "agent-device-release"]) {
  test(`${name} is manual-only and compiles each native target through the shared action`, async () => {
    const path = new URL(`../../../../.github/workflows/${name}.yml`, import.meta.url);
    const config = workflow.parse(Bun.YAML.parse(await readFile(path, "utf8")));
    const job = config.jobs[name === "agent-device-release" ? "binary" : "package"]!;
    expect(
      job.steps?.filter((step) => step.uses === "./.github/actions/compile-agent-device"),
    ).toHaveLength(1);
    const targets = job
      .strategy!.matrix.include.map((entry) => entry.target ?? entry["device-target"])
      .sort((left, right) => (left ?? "").localeCompare(right ?? ""));
    const expected =
      name === "agent-device-release"
        ? ["darwin-arm64", "darwin-x64", "win32-x64", "linux-x64", "linux-arm64"]
        : ["darwin-arm64", "darwin-x64", "win32-x64"];
    expect(targets).toEqual(expected.sort((left, right) => left.localeCompare(right)));
  });
}
