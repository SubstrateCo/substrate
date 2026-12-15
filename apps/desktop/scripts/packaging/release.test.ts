import manifest from "../../package.json" with { type: "json" };
import { expect, test } from "bun:test";

type Workflow = {
  permissions: { contents: string };
  jobs: {
    package: {
      strategy: {
        matrix: { include: { platform: string; os: string; arch: string; channel?: string }[] };
      };
      steps: { name?: string; run?: string; with?: { path?: string } }[];
    };
    publish?: { steps: { run?: string }[] };
  };
};

test("test and production CI build both Mac CPUs natively with non-colliding update feeds", async () => {
  for (const name of ["desktop-build", "desktop-release"]) {
    const source = await Bun.file(
      new URL(`../../../../.github/workflows/${name}.yml`, import.meta.url),
    ).text();
    // SAFETY: These repository-owned workflows declare the jobs inspected and asserted below.
    const workflow = Bun.YAML.parse(source) as Workflow;
    const matrix = workflow.jobs.package.strategy.matrix.include;
    expect(matrix).toEqual([
      { platform: "windows-x64", os: "windows-latest", arch: "x64" },
      { platform: "macos-arm64", os: "macos-15", arch: "arm64", channel: "latest" },
      { platform: "macos-x64", os: "macos-15-intel", arch: "x64", channel: "latest-x64" },
    ]);
    const packaging = workflow.jobs.package.steps.find((step) =>
      step.run?.includes("electron-builder --mac"),
    )?.run;
    expect(packaging).toContain("--${{ matrix.arch }}");
    expect(packaging).toContain("-c.publish.channel=${{ matrix.channel }}");
    expect(source).toContain("bun run check:desktop-artifacts ${{ matrix.arch }}");
    expect(source).toContain('process.arch !== "${{ matrix.arch }}"');
    if (name === "desktop-build") {
      expect(workflow.permissions.contents).toBe("read");
      expect(packaging).toContain("--publish never");
      expect(source).not.toContain("--publish always");
    } else {
      const publishing = workflow.jobs.publish?.steps.map((step) => step.run).join("\n");
      for (const arch of ["arm64", "x64"]) {
        for (const extension of ["dmg", "zip"]) {
          const artifact = manifest.build.mac.artifactName
            .replace("${productName}", manifest.build.productName)
            .replace("${arch}", arch)
            .replace("${ext}", extension);
          expect(publishing).toContain(artifact);
        }
      }
      expect(publishing).toContain("latest-mac.yml");
      expect(publishing).toContain("latest-x64-mac.yml");
    }
  }
});

test("macOS packaging uses the explicit CI architecture for both installation and updates", () => {
  expect(manifest.build.mac.target).toEqual(["dmg", "zip"]);
  expect(manifest.build.mac.artifactName).toBe("${productName}-mac-${arch}.${ext}");
  expect(manifest.build.dmg.artifactName).toBe(manifest.build.mac.artifactName);
});
