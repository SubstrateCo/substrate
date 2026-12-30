import type { KnipConfig } from "knip";

function productionSources(pattern: string): string[] {
  return [
    `${pattern}!`,
    "!src/**/*.{test,spec,tear,stories}.{js,ts,tsx}!",
    "!src/**/*.test-helper.{js,ts,tsx}!",
    "!src/**/{__tests__,__fixtures__,__mocks__,testing,test-support}/**!",
    "!src/**/*test-support*.{ts,tsx}!",
  ];
}

export default {
  workspaces: {
    ".": {
      entry: [".railway/**/*.test.ts", "deploy/**/*.test.ts"],
      project: ["*.{js,ts}", ".railway/*.ts", "deploy/**/*.test.ts"],
      // oxlint's type-aware linting uses it; no source file imports it.
      ignoreDependencies: ["tsrs"],
    },
    "apps/agent-daemon": {
      entry: ["src/**/*.tear.ts", "src/main.ts!", "src/harness/worker/harness-worker.ts!"],
      project: [...productionSources("src/**/*.ts"), "scripts/**/*.ts"],
      ignoreDependencies: ["sdk"],
    },
    "apps/desktop": {
      // Bun's custom bundlers and Electron load these outside the import graph.
      entry: [
        "src/**/*.tear.ts",
        "src/boot.ts!",
        "src/main.ts!",
        "src/preload.ts!",
        "src/overlay-preload.ts!",
        "src/meeting-preload.ts!",
        "src/media-preload.ts!",
        "src/cache/workspace-cache-worker.ts!",
        "scripts/packaging/after-pack.mjs!",
      ],
      project: [...productionSources("src/**/*.{js,ts}"), "scripts/**/*.{js,ts}"],
    },
    "apps/server": {
      // Runtime scripts and the public API export are discovered from package.json.
      entry: [
        "{src,scripts}/**/*.test.ts",
        "src/**/*.tear.ts",
        "scripts/seed-calendar-e2e.ts",
        "scripts/start-integration.ts",
        "scripts/integration-mcp-egress.ts",
        "sandbox/*.sandbox.ts",
        "playwright.work-budget.config.ts",
      ],
      project: [
        ...productionSources("src/**/*.{ts,tsx}"),
        "scripts/**/*.ts",
        "integration/**/*.ts",
        "sandbox/**/*.ts",
        "*.config.ts",
      ],
      bun: true,
    },
    "apps/web": {
      // Bun discovery misses src in `bun test --parallel src scripts`.
      entry: ["{src,scripts}/**/*.test.{ts,tsx}", "src/**/*.tear.ts"],
      project: [
        ...productionSources("src/**/*.{ts,tsx,css}"),
        "e2e/**/*.ts",
        "scripts/**/*.ts",
        "*.config.ts",
      ],
    },
    "apps/admin": {
      project: [...productionSources("src/**/*.{ts,tsx,css}"), "*.config.ts"],
    },
    // Package entry points come from each package.json exports map.
    "packages/agent-avatars": {
      entry: ["src/**/*.tear.ts"],
      project: [
        ...productionSources("src/**/*.{ts,tsx}"),
        "!src/motion/characters/contract.ts!",
        "playground/**/*.{ts,tsx}",
      ],
      vite: { config: ["playground/vite.config.ts"] },
    },
    "packages/agent-host": {
      entry: ["src/**/*.tear.ts"],
      project: productionSources("src/**/*.ts"),
    },
    "packages/client-storage": {
      entry: ["src/**/*.tear.ts"],
      project: [...productionSources("src/**/*.ts"), "*.config.ts"],
      drizzle: { config: ["drizzle.config.ts", "workspace-cache.drizzle.config.ts"] },
    },
    "packages/contracts": {
      entry: ["src/**/*.tear.ts"],
      project: productionSources("src/**/*.{js,ts}"),
    },
    "packages/database": {
      entry: ["src/**/*.{test,tear}.ts"],
      project: [...productionSources("src/**/*.ts"), "*.config.ts"],
      bun: true,
    },
    "tooling/architecture-lint": {
      entry: ["src/**/*.test.ts"],
      project: ["src/**/*.ts"],
    },
    "tooling/design-lint": {
      entry: ["src/**/*.test.ts"],
      project: ["src/**/*.ts"],
    },
    "tooling/agent-evals": {
      // Docker and subprocess tests launch these by path.
      entry: ["src/cli.ts", "src/evolution/cli.ts", "src/experiments/crash-worker.fixture.ts"],
    },
    "packages/events": {
      entry: ["src/**/*.tear.ts"],
      project: productionSources("src/**/*.ts"),
    },
    "packages/harness-runtime": {
      entry: ["src/**/*.tear.ts"],
      project: productionSources("src/**/*.ts"),
      ignoreDependencies: [
        "@agentclientprotocol/claude-agent-acp",
        "@agentclientprotocol/codex-acp",
      ],
    },
    "packages/realtime-client": {
      project: productionSources("src/**/*.ts"),
    },
  },
} satisfies KnipConfig;
