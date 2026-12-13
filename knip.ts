import type { KnipConfig } from "knip";

export default {
  workspaces: {
    ".": {
      entry: [".railway/**/*.test.ts", "deploy/**/*.test.ts"],
      project: ["*.{js,ts}", ".railway/*.ts", "deploy/**/*.test.ts"],
      // oxlint's type-aware linting uses it; no source file imports it.
      ignoreDependencies: ["tsrs"],
    },
    "apps/desktop": {
      // Bun's custom bundlers and Electron load these outside the import graph.
      entry: [
        "src/**/*.tear.ts",
        "src/preload.ts",
        "src/overlay-preload.ts",
        "src/meeting-preload.ts",
        "src/harness/worker/harness-worker.ts",
      ],
      project: ["src/**/*.{js,ts}", "scripts/**/*.{js,ts}"],
      ignoreDependencies: ["sdk"],
    },
    "apps/server": {
      // Runtime scripts and the public API export are discovered from package.json.
      entry: [
        "{src,scripts}/**/*.test.ts",
        "scripts/seed-calendar-e2e.ts",
        "scripts/start-integration.ts",
        "sandbox/*.sandbox.ts",
        "playwright.work-budget.config.ts",
      ],
      project: [
        "src/**/*.{ts,tsx}",
        "scripts/**/*.ts",
        "integration/**/*.ts",
        "sandbox/**/*.ts",
        "*.config.ts",
      ],
      bun: true,
    },
    "apps/web": {
      // Bun discovery misses src in `bun test --parallel src scripts`.
      entry: [
        "{src,scripts}/**/*.test.{ts,tsx}",
        "src/**/*.tear.ts",
        "e2e/test-support/screenshots.ts",
      ],
      project: ["src/**/*.{ts,tsx,css}", "e2e/**/*.ts", "scripts/**/*.ts", "*.config.ts"],
    },
    "apps/admin": {
      project: ["src/**/*.{ts,tsx,css}", "*.config.ts"],
    },
    // Package entry points come from each package.json exports map.
    "packages/agent-avatars": {
      entry: ["src/**/*.tear.ts"],
      project: ["src/**/*.{ts,tsx}", "playground/**/*.{ts,tsx}"],
    },
    "packages/agent-host": {
      entry: [],
      project: ["src/**/*.ts"],
    },
    "packages/client-storage": {
      entry: ["src/**/*.tear.ts"],
      project: ["src/**/*.ts", "*.config.ts"],
      drizzle: { config: ["drizzle.config.ts", "workspace-cache.drizzle.config.ts"] },
    },
    "packages/contracts": {
      entry: [],
      project: ["src/**/*.{js,ts}"],
    },
    "packages/database": {
      entry: ["src/**/*.{test,tear}.ts"],
      project: ["src/**/*.ts", "*.config.ts"],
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
    "packages/harness-runtime": {
      entry: [],
      project: ["src/**/*.ts"],
      ignoreDependencies: [
        "@agentclientprotocol/claude-agent-acp",
        "@agentclientprotocol/codex-acp",
      ],
    },
  },
} satisfies KnipConfig;
