import type { HarnessSignInState } from "@substrate/contracts/harness-runtime";
import type { HarnessAPI } from "@substrate/contracts/harness/ipc";

import { installHarnessDeviceFixture, clearHarnessDeviceFixture } from "@/api/device/test-support";
import { appProviders } from "@/components/test-support";
import { Button } from "@/components/ui/button";
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, expect, test } from "bun:test";

const { HarnessAccount } = await import("./harness-account");
const { useHarnessReadiness } = await import("../runtime/use-harness-readiness");
const { queryKeys } = await import("@/queries/keys");

test("cancelling before native sign-in starts cancels the eventual login without reopening it", async () => {
  const started = Promise.withResolvers<HarnessSignInState>();
  const cancelled: string[] = [];
  const bridge = {
    synchronize: async () => ({ connected: true, organizationId: "org" }),
    listModels: async () => ({
      harness: "codex",
      status: "sign-in",
      models: [],
      auth: { methods: [{ id: "login", name: "Sign in", type: "agent" }], signOut: false },
    }),
    signIn: () => started.promise,
    cancelSignIn: async ({ loginId }: { loginId: string }) => {
      cancelled.push(loginId);
    },
  };
  Object.defineProperty(window, "substrateHarness", { configurable: true, value: bridge });
  const { Providers, client } = await appProviders({
    scope: { organizationId: "org", userId: "user" },
  });
  const view = render(
    <Providers>
      <HarnessAccount harness="codex">{null}</HarnessAccount>
    </Providers>,
  );
  try {
    await waitFor(() => expect(view.getByRole("button", { name: "Connect Codex" })).toBeDefined());
    await act(async () => {
      fireEvent.click(view.getByRole("button", { name: "Connect Codex" }));
    });
    await act(async () => {
      fireEvent.click(view.getByRole("button", { name: "Cancel" }));
    });
    expect(view.queryByRole("dialog")).toBeNull();
    await act(async () => {
      started.resolve({
        loginId: "late-login",
        harness: "codex",
        type: "agent",
        status: "running",
        output: "",
        cursor: 0,
      });
    });
    await waitFor(() => expect(cancelled).toEqual(["late-login"]));
    expect(view.queryByRole("dialog")).toBeNull();
  } finally {
    view.unmount();
    client.clear();
  }
});

afterEach(() => {
  clearHarnessDeviceFixture();
  cleanup();
  clearHarnessDeviceFixture();
});

function RuntimeStep() {
  const { readiness } = useHarnessReadiness();
  return (
    <HarnessAccount harness="codex">
      <Button type="button" disabled={readiness.codex !== "ready"}>
        Continue
      </Button>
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
  installHarnessDeviceFixture(bridge);
  const { Providers, client } = await appProviders({
    scope: { organizationId: "org", userId: "user" },
  });
  client.setQueryData(queryKeys.harnessStatus("user", "org"), [inspection]);
  const view = render(
    <Providers>
      <RuntimeStep />
    </Providers>,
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
