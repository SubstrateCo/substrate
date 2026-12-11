import pluginQuery from "@tanstack/eslint-plugin-query";
import pluginRouter from "@tanstack/eslint-plugin-router";

import contracts from "./packages/contracts/package.json" with { type: "json" };
import database from "./packages/database/package.json" with { type: "json" };
import { architectureConfig } from "./tooling/architecture-lint/src/config.ts";
import { designConfig } from "./tooling/design-lint/src/config.ts";
import { mobileConfig } from "./tooling/mobile-lint/src/config.ts";
import { correctness } from "@effect/tsgo/oxlint-presets";
import { configs } from "ai-deslop";
import { defineConfig } from "oxlint";

const tanstackRecommendedRules = Object.fromEntries(
  [pluginQuery, pluginRouter]
    .flatMap((plugin) => Object.keys(plugin.configs["flat/recommended"][0]?.rules ?? {}))
    .map((rule) => [rule, "error" as const]),
);

const effectCorrectnessRules = Object.fromEntries(
  Object.keys(correctness.rules ?? {}).map((rule) => [rule, "error" as const]),
);

export default defineConfig({
  ignorePatterns: [".opencode/**", "tooling/design-lint/**", "tooling/mobile-lint/**"],
  plugins: [...(correctness.plugins ?? []), "unicorn", "typescript", "oxc", "react"],
  jsPlugins: [
    "ai-deslop",
    "@shadcn/lint",
    "@tanstack/eslint-plugin-query",
    "@tanstack/eslint-plugin-router",
    ...designConfig.jsPlugins,
    ...architectureConfig.jsPlugins,
    ...mobileConfig.jsPlugins,
  ],
  options: configs.recommended.options,
  settings: designConfig.settings,
  rules: {
    ...configs.recommended.rules,
    ...tanstackRecommendedRules,
    ...effectCorrectnessRules,
    "effecttsgo/effect-try-without-catch": "error",
    "effecttsgo/effect-in-failure": "error",
    "effecttsgo/effect-in-void-success": "error",
    "effecttsgo/global-error-in-effect-catch": "error",
    "effecttsgo/global-error-in-effect-failure": "error",
    "effecttsgo/lazy-promise-in-effect-sync": "error",
    "effecttsgo/multiple-effect-provide": "error",
    "effecttsgo/return-effect-in-gen": "error",
    "effecttsgo/run-effect-inside-effect": "error",
    "effecttsgo/unknown-in-effect-catch": "error",
    "effecttsgo/unnecessary-effect-gen": "warn",
    "effecttsgo/unnecessary-fail-yieldable-error": "warn",
    "effecttsgo/catch-all-to-map-error": "warn",
    "react/error-boundaries": "error",
    "react/globals": "error",
    "react/immutability": "error",
    "react/incompatible-library": "error",
    "react/preserve-manual-memoization": "error",
    "react/purity": "error",
    "react/refs": "error",
    "react/set-state-in-effect": "error",
    "react/set-state-in-render": "error",
    "react/static-components": "error",
    "react/unsupported-syntax": "error",
    "react/use-memo": "error",
    "react/void-use-memo": "error",
    "no-nested-ternary": "error",
    "deslop/no-duplicate-types": [
      "error",
      {
        enumComparison: "contextual",
        independentRoots: ["apps/web", "apps/admin", "apps/mobile", "apps/server"],
        schemas: { libraries: ["zod"], matchTypes: true },
        drizzle: { models: ["select", "insert"], matchTypes: true },
      },
    ],
    "deslop/no-pass-through-schema": ["error", { libraries: ["zod"] }],
    "deslop/no-renamed-imports": "error",
    "deslop/no-reexports-outside-entrypoints": [
      "error",
      {
        entrypoints: [
          "**/index.ts",
          "apps/server/src/app.ts",
          ...Object.values(contracts.exports).map(
            (entry) => `packages/contracts/${entry.slice(2)}`,
          ),
          ...Object.values(database.exports).map((entry) => `packages/database/${entry.slice(2)}`),
        ],
      },
    ],
    "deslop/max-boolean-conditions": ["error", { maxConditions: 3 }],
    ...architectureConfig.rules,
  },
  overrides: [
    {
      files: [
        "apps/server/src/integrations/google/client.ts",
        "apps/server/src/v1/calendar/{google,sync,sync-worker,sync-loop}.ts",
        "packages/database/src/features/calendar/sync-repository.ts",
        "apps/server/src/v1/notifications/push{,-client,-loop,-worker}.ts",
        "packages/database/src/features/notifications/push/delivery-repository.ts",
      ],
      rules: {
        "effecttsgo/global-date-in-effect": "error",
        "effecttsgo/global-random": "error",
        "effecttsgo/global-random-in-effect": "error",
        "effecttsgo/global-timers": "error",
        "effecttsgo/global-timers-in-effect": "error",
        "effecttsgo/promise-all-in-effect": "error",
        "effecttsgo/promise-race-in-effect": "error",
        "effecttsgo/abort-controller-in-effect": "error",
      },
    },
    {
      // Expo and Babel load these build-time configurations as CommonJS.
      files: ["apps/mobile/metro.config.js", "apps/mobile/babel.config.js"],
      rules: { "typescript/no-require-imports": "off" },
    },
    {
      files: ["apps/{web,admin}/**"],
      rules: designConfig.rules,
    },
    {
      files: ["apps/{web,admin}/src/**"],
      rules: {
        // Pedantic and style React rules that the correctness category does not turn on. They run
        // only on the renderer: Playwright fixtures and desktop services call unrelated `use` APIs.
        "react/rules-of-hooks": "error",
        "react/hooks": "error",
        "react/capitalized-calls": "error",
        "react/memo-dependencies": "error",
        "react/jsx-no-useless-fragment": "error",
        "react/jsx-no-target-blank": "error",
        "react/iframe-missing-sandbox": "error",
        "react/checked-requires-onchange-or-readonly": "error",
        "react/jsx-no-comment-textnodes": "error",
        "react/no-unescaped-entities": "error",
        "react/no-namespace": "error",
        "react/style-prop-object": "error",
        "react/self-closing-comp": "error",
        "react/jsx-curly-brace-presence": "error",
        "react/jsx-boolean-value": "error",
        "react/jsx-fragments": "error",
        // Render callbacks are allowed when their prop name starts with "render".
        "react/no-unstable-nested-components": "error",
        "react/exhaustive-effect-dependencies": "error",
        // Files that export components export only components, so Fast Refresh keeps their state.
        "react/only-export-components": ["error", { allowConstantExport: true }],
      },
    },
    {
      files: ["apps/web/src/**"],
      rules: {
        "no-restricted-properties": [
          "error",
          ...[
            "substrateHarness",
            "substrateAgentWork",
            "substrateWindow",
            "substrateDesktopSettings",
            "substrateRealtime",
          ].map((property) => ({
            object: "window",
            property,
            message: "Use lib/desktop/bridges.ts.",
          })),
        ],
      },
    },
    {
      files: ["apps/web/src/lib/desktop/bridges.ts"],
      rules: { "no-restricted-properties": "off" },
    },
    {
      // TanStack Router's autoCodeSplitting moves route components into their own modules.
      files: ["apps/{web,admin}/src/routes/**"],
      rules: { "react/only-export-components": "off" },
    },
    {
      files: [
        "apps/{web,admin}/src/components/ui/input.tsx",
        "apps/{web,admin}/src/components/ui/textarea.tsx",
        "apps/{web,admin}/src/components/ui/select.tsx",
      ],
      rules: {
        "shadcn/no-arbitrary-values": [
          "error",
          { allow: ["transition-[border-color,box-shadow]"] },
        ],
      },
    },
    {
      files: ["apps/{web,admin}/src/components/ui/**"],
      rules: {
        "shadcn/no-restyle": "off",
        // Each browser app owns a copy of the shadcn primitives and their component contracts.
        "deslop/no-duplicate-types": "off",
        // Generated shadcn code, such as the react-day-picker component map in calendar.tsx.
        "react/no-unstable-nested-components": "off",
        // Generated shadcn code exports helpers such as buttonVariants beside components.
        "react/only-export-components": "off",
      },
    },
    {
      files: ["apps/{web,admin}/src/components/ui/alert.tsx"],
      rules: {
        "shadcn/no-arbitrary-values": ["error", { allow: ["grid-cols-[auto_1fr]"] }],
      },
    },
    {
      files: ["apps/{web,admin}/src/components/ui/card.tsx"],
      rules: {
        "shadcn/no-arbitrary-values": [
          "error",
          { allow: ["grid-cols-[1fr_auto]", "grid-rows-[auto_auto]"] },
        ],
      },
    },
    ...designConfig.overrides,
    ...architectureConfig.overrides,
    ...mobileConfig.overrides,
  ],
});
