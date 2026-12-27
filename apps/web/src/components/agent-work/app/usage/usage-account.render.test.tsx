import { UsageAccount } from "./usage-account";
import { appProviders } from "@/components/test-support";
import { render } from "@testing-library/react";
import { expect, test } from "bun:test";

test("a cached local sign-in never labels a different desktop's report", async () => {
  const { Providers, client } = await appProviders({
    scope: { userId: "owner", organizationId: "org" },
  });
  Object.defineProperty(window, "substrateAgentWork", {
    configurable: true,
    value: { homedAgents: async () => [{ userAgentId: "local", liveTurnIds: [] }] },
  });
  Object.defineProperty(window, "substrateHarness", {
    configurable: true,
    value: {
      synchronize: async () => ({ organizationId: "org" }),
      listModels: async () => ({
        harness: "claude",
        status: "ready",
        models: [],
        auth: {
          methods: [],
          signOut: true,
          accounts: [
            { label: "Personal", active: false },
            { label: "Work", email: "owner@example.com", active: true },
          ],
        },
      }),
    },
  });
  const account = (agentId: string) => (
    <Providers>
      <UsageAccount harness="claude" agentId={agentId} />
    </Providers>
  );
  const view = render(account("local"));
  try {
    await view.findByText("Signed in: owner@example.com");
    view.rerender(account("remote"));
    expect(view.queryByText(/owner@example.com/)).toBeNull();
  } finally {
    view.unmount();
    client.clear();
    Reflect.deleteProperty(window, "substrateHarness");
    Reflect.deleteProperty(window, "substrateAgentWork");
  }
});
