import { test, type ViewportSize } from "@playwright/test";

export const phoneAndDesktop: ViewportSize[] = [
  { width: 390, height: 844 },
  { width: 1440, height: 900 },
];

// Runs independent checks side by side, each in its own step. Each check must use its own page
// and must not change state that another check reads. Every check runs to the end, then the
// first failure is thrown.
export async function parallelSteps(steps: [title: string, run: () => Promise<void>][]) {
  const results = await Promise.allSettled(steps.map(([title, run]) => test.step(title, run)));
  for (const result of results) if (result.status === "rejected") throw result.reason;
}

export function atEachViewport(
  title: string,
  run: (viewport: ViewportSize) => Promise<void>,
  viewports = phoneAndDesktop,
) {
  return parallelSteps(
    viewports.map((viewport) => [`${title} at ${viewport.width}px`, () => run(viewport)]),
  );
}
