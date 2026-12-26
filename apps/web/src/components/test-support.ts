import type { QueryClient } from "@tanstack/react-query";

import { act, createElement, type ReactNode } from "react";

import type { WorkspaceScope } from "@/components/workspace/workspace-scope-context";
/**
 * Render-budget tests: a DOM (happy-dom) and the React Compiler, for `*.render.test.tsx` only.
 *
 * Import this module first, then load the components under test with a dynamic `import()`: the
 * compiler plugin applies only to modules loaded after it is registered. `bun test --parallel`
 * isolates each test file, so other tests keep running without a DOM and without the plugin.
 */
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { plugin } from "bun";
import { afterAll } from "bun:test";
import { readFileSync } from "node:fs";
import { transform } from "oxc-transform-react";

GlobalRegistrator.register({ url: "http://localhost:3000/" });
// React reads this flag to allow act() outside a test renderer.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
afterAll(async () => {
  const { cleanup } = await import("@testing-library/react/pure");
  await act(async () => cleanup());
  await GlobalRegistrator.unregister();
});

const appSource = /[\\/]apps[\\/]web[\\/]src[\\/](?!.*\.test\.tsx?$).*\.tsx?$/;

// The app compiles every module with the React Compiler (vite `react({ compiler: true })`, which
// runs oxc-transform-react). Bun's own transpiler does not, so render counts would not match
// production. This applies the same compiler to the app's modules.
plugin({
  name: "react-compiler",
  setup(build) {
    build.onLoad({ filter: appSource }, async ({ path }) => {
      const result = await transform(path, readFileSync(path, "utf8"), {
        jsx: { runtime: "automatic", development: false, refresh: false },
        reactCompiler: {},
      });
      return { contents: result.code, loader: "js" };
    });
  },
});

/**
 * The app-wide providers most components expect: a query client, the tooltip provider, and an
 * optional workspace scope. Loaded after the plugin, so the app's tooltip module is compiled like
 * the rest. Callable directly as a component (`const Providers = await appProviders()`) or
 * destructured as `{ Providers, client }`.
 */
export async function appProviders(options?: { client?: QueryClient; scope?: WorkspaceScope }) {
  const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
  const { TooltipProvider } = await import("@/components/ui/tooltip");
  const WorkspaceScopeContext = options?.scope
    ? (await import("@/components/workspace/workspace-scope-context")).WorkspaceScopeContext
    : null;
  const client =
    options?.client ?? new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const scope = options?.scope;
  function AppProviders({ children }: { children: ReactNode }) {
    const content =
      WorkspaceScopeContext && scope
        ? createElement(WorkspaceScopeContext.Provider, { value: scope }, children)
        : children;
    return createElement(
      QueryClientProvider,
      { client },
      createElement(TooltipProvider, null, content),
    );
  }
  return Object.assign(AppProviders, { Providers: AppProviders, client });
}

/** Counts renders by key, such as one key per list row. */
export function renderCounter() {
  const counts = new Map<string, number>();
  return {
    hit(key: string) {
      counts.set(key, (counts.get(key) ?? 0) + 1);
    },
    /** Renders since the last reset, by key, without zero entries. */
    counts() {
      return Object.fromEntries(counts);
    },
    total() {
      let sum = 0;
      for (const count of counts.values()) sum += count;
      return sum;
    },
    reset() {
      counts.clear();
    },
  };
}
