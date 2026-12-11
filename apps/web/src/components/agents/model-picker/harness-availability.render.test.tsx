import "@/components/test-support";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { Button } from "@/components/ui/button";
import { TooltipProvider } from "@/components/ui/tooltip";
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, expect, mock, test } from "bun:test";

await mock.module("@/components/workspace/workspace-scope-context", () => ({
  useWorkspaceScope: () => ({ organizationId: "org", userId: "user" }),
}));

const { HarnessAvailability } = await import("./harness-availability");
const { useHarnessReadiness } = await import("../runtime/use-harness-readiness");
const { queryKeys } = await import("@/queries/keys");
const { canUseHarness } = await import("@/lib/agents/harness/harness-readiness");

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(window, "substrateHarness");
});

function RuntimeStep() {
  const { readiness } = useHarnessReadiness();
  return (
    <>
      <HarnessAvailability harness="codex" />
      <Button type="button" disabled={!canUseHarness(readiness.codex)}>
        Next: Model
      </Button>
    </>
  );
}

test("checking again after installing Codex clears its cached unavailable catalog and unlocks onboarding", async () => {
  let installed = false;
  const bridge = {
    synchronize: async () => ({ organizationId: "org" }),
    status: async () => ({
      harnesses: [
        {
          harness: "codex",
          available: installed,
          docsUrl: "https://example.com/install",
          missing: installed
            ? undefined
            : { code: "not-installed", message: "Codex is not installed." },
        },
      ],
    }),
    listModels: async () => ({
      harness: "codex",
      status: installed ? "ready" : "unavailable",
      models: [],
    }),
  };
  Object.defineProperty(window, "substrateHarness", { configurable: true, value: bridge });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(queryKeys.harnessModels("user", "org", "codex"), {
    harness: "codex",
    status: "unavailable",
    models: [],
  });
  const view = render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <RuntimeStep />
      </TooltipProvider>
    </QueryClientProvider>,
  );
  await waitFor(() => expect(view.getByText(/Codex isn’t installed/)).toBeDefined());
  expect(view.getByRole("button", { name: "Next: Model" })).toHaveProperty("disabled", true);
  installed = true;
  await act(async () => {
    fireEvent.click(view.getByRole("button", { name: "Check again" }));
  });
  await waitFor(() =>
    expect(view.getByRole("button", { name: "Next: Model" })).toHaveProperty("disabled", false),
  );
  expect(client.getQueryData(queryKeys.harnessModels("user", "org", "codex"))).toMatchObject({
    status: "ready",
  });
  client.clear();
});
