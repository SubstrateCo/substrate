import { UsageAccount } from "./usage-account";
import {
  clearHarnessDeviceFixture,
  deviceA,
  installHarnessDeviceFixture,
} from "@/api/device/test-support";
import { appProviders } from "@/components/test-support";
import { render } from "@testing-library/react";
import { expect, test } from "bun:test";

test("a cached local sign-in never labels a different desktop's report", async () => {
  const { Providers, client } = await appProviders({
    scope: { userId: "user", organizationId: "org" },
  });
  const deviceClient = installHarnessDeviceFixture({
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
  });
  deviceClient.homedAgents = async () => [{ userAgentId: "local", liveTurnIds: [] }];
  const account = (agentId: string) => (
    <Providers>
      <UsageAccount harness="claude" agentId={agentId} deviceId={deviceA} />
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
    clearHarnessDeviceFixture();
  }
});
