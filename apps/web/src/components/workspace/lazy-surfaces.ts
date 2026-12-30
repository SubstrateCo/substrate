import { lazy } from "react";

/**
 * The renderer's only dynamic imports, for code splitting alone. Each surface mounts only when it
 * opens, so its code and libraries stay out of the startup chunk. Route components split through
 * `autoCodeSplitting`; these surfaces are driven by state or search params, not by a route match.
 *
 * Architecture rule W3 forbids `import()` in the renderer and makes one exception: this file
 * (`architecture.config.json`). A new lazy surface goes here and nowhere else; prefer a route,
 * which the router splits without `import()`.
 */

/** Every record type's detail view, shown in the record sheet. */
export const LazyRecordSheetContent = lazy(() =>
  import("@/components/workspace/workspace-record-sheet-content").then((module) => ({
    default: module.RecordSheetContent,
  })),
);

/** The workspace search results panel. */
export const loadWorkspaceSearch = () =>
  import("@/components/search/workspace-search").then((module) => ({
    default: module.WorkspaceSearch,
  }));
export const LazyWorkspaceSearch = lazy(loadWorkspaceSearch);

export const LazyAgentUsagePage = lazy(() =>
  import("@/components/agent-work/app/usage/usage-page").then((module) => ({
    default: module.UsagePage,
  })),
);

export const LazyFirstAgentOnboarding = lazy(() =>
  import("@/components/onboarding/first-agent-onboarding").then((module) => ({
    default: module.FirstAgentOnboarding,
  })),
);

/** Diagram engines load only for visible fenced diagrams, never for plain Markdown. */
export const loadMermaidRenderer = () => import("@/components/messaging/markdown/render-mermaid");
export const loadPlantUmlRenderer = () => import("@/components/messaging/markdown/render-plantuml");
