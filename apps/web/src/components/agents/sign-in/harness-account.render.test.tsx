import "@/components/test-support";
import type { HarnessAPI } from "@substrate/contracts/harness/ipc";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { Button } from "@/components/ui/button";
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, expect, mock, test } from "bun:test";

await mock.module("@/components/workspace/workspace-scope-context", () => ({
  useWorkspaceScope: () => ({ organizationId: "org", userId: "user" }),
}));

const { HarnessAccount } = await import("./harness-account");
const { useHarnessReadiness } = await import("../runtime/use-harness-readiness");
const { queryKeys } = await import("@/queries/keys");

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(window, "substrateHarness");
});

function RuntimeStep() {
  const { readiness } = useHarnessReadiness();
  return (
    <HarnessAccount harness="codex">
      {() => (
        <Button type="button" disabled={readiness.codex !== "ready"}>
          Continue
        </Button>
      )}
    </HarnessAccount>
  );
}

test("successful harness sign-in rechecks native readiness and clears the setup notice without a manual refresh", async () => {
  let signedIn = false;
  let cachedSignedIn = false;
  const inspection = {
    harness: "codex" as const,
    available: true,
    docsUrl: "https://example.com/setup",
  };
  const bridge: Pick<HarnessAPI, "synchronize" | "status" | "listModels" | "signIn"> = {
    synchronize: async () => ({ connected: true, organizationId: "org" }),
    status: async (input) => {
      if (input?.refresh) cachedSignedIn = signedIn;
      return { connected: true, organizationId: "org", harnesses: [inspection] };
    },
    listModels: async () => ({
      harness: "codex",
      status: cachedSignedIn ? "ready" : "sign-in",
      models: [],
      auth: { methods: [{ id: "login", name: "Sign in", type: "agent" }], signOut: false },
    }),
    signIn: async () => {
      signedIn = true;
      return {
        loginId: "login",
        harness: "codex",
        type: "agent",
        status: "succeeded",
        output: "",
        cursor: 0,
      };
    },
  };
  Object.defineProperty(window, "substrateHarness", { configurable: true, value: bridge });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(queryKeys.harnessStatus("user", "org"), [inspection]);
  const view = render(
    <QueryClientProvider client={client}>
      <RuntimeStep />
    </QueryClientProvider>,
  );
  try {
    await waitFor(() => expect(view.getByRole("button", { name: "Connect Codex" })).toBeDefined());
    expect(view.getByRole("button", { name: "Continue" })).toHaveProperty("disabled", true);
    await act(async () => {
      fireEvent.click(view.getByRole("button", { name: "Connect Codex" }));
    });
    await waitFor(() =>
      expect(view.getByRole("button", { name: "Continue" })).toHaveProperty("disabled", false),
    );
    expect(view.queryByText("Connect your Codex account so this agent can run.")).toBeNull();
    expect(view.getByText("Codex account connected")).toBeDefined();
  } finally {
    view.unmount();
    client.clear();
  }
});
