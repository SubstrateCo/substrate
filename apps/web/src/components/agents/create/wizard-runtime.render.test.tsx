import type { HarnessKind } from "@substrate/contracts/harness-runtime";

import {
  clearHarnessDeviceFixture,
  deviceA,
  installHarnessDeviceFixture,
} from "@/api/device/test-support";
import { appProviders } from "@/components/test-support";
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, expect, mock, test } from "bun:test";

const requests = await import("@/api/agents/requests");
await mock.module("@/api/agents/requests", () => ({
  ...requests,
  listAgentDevices: async () => [
    { id: deviceA, name: "Home desktop", current: true, online: true, backgroundPaused: false },
  ],
}));
const { useNewAgentWizard } = await import("./new-agent-wizard");

afterEach(() => {
  clearHarnessDeviceFixture();
  cleanup();
  clearHarnessDeviceFixture();
});

function Wizard() {
  const wizard = useNewAgentWizard(() => {});
  return (
    <form {...wizard.formProps}>
      {wizard.fields}
      {wizard.back}
      {wizard.submit}
    </form>
  );
}

test("late higher-priority readiness does not switch the wizard's runtime or model step", async () => {
  const slower = Promise.withResolvers<{
    harness: HarnessKind;
    status: "ready";
    models: { id: string; name: string }[];
  }>();
  installHarnessDeviceFixture({
    synchronize: async () => ({ connected: true, organizationId: "org" }),
    status: async () => ({
      connected: true,
      organizationId: "org",
      harnesses: ["opencode", "codex"].map((harness) => ({
        harness,
        available: true,
        docsUrl: "https://example.test/setup",
      })),
    }),
    listModels: async ({ harness }: { harness: HarnessKind }) =>
      harness === "opencode"
        ? slower.promise
        : { harness, status: "ready", models: [{ id: "codex-model", name: "Codex model" }] },
  });
  const { Providers, client } = await appProviders({
    scope: { organizationId: "org", userId: "user" },
  });
  const view = render(
    <Providers>
      <Wizard />
    </Providers>,
  );
  try {
    await view.findByRole("radio", { name: /Codex/, checked: true }, { timeout: 3_000 });
    expect(view.getByRole("button", { name: "Next: Model" })).toHaveProperty("disabled", false);
    fireEvent.submit(view.getByRole("button", { name: "Next: Model" }).closest("form")!);
    await waitFor(() => expect(view.getByRole("combobox", { name: "Codex models" })).toBeDefined());
    fireEvent.click(view.getByRole("option", { name: "Codex model" }));
    await act(async () => {
      slower.resolve({
        harness: "opencode",
        status: "ready",
        models: [{ id: "opencode-model", name: "OpenCode model" }],
      });
    });
    await waitFor(() => expect(client.isFetching()).toBe(0));
    expect(view.getByRole("combobox", { name: "Codex models" })).toBeDefined();
    expect(view.queryByRole("combobox", { name: "OpenCode models" })).toBeNull();
    fireEvent.submit(view.getByRole("button", { name: "Next: Details" }).closest("form")!);
    expect(view.getByText("Codex · Codex model · Home desktop")).toBeDefined();
    fireEvent.click(view.getByRole("button", { name: "Back" }));
    fireEvent.click(view.getByRole("button", { name: "Back" }));
    expect(view.getByRole("radio", { name: /Codex/, checked: true })).toBeDefined();
  } finally {
    slower.resolve({ harness: "opencode", status: "ready", models: [] });
    cleanup();
    client.clear();
  }
});
