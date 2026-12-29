import type { HarnessModelCatalog } from "@substrate/contracts/harness-runtime";

import { appProviders } from "@/components/test-support";
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, expect, test } from "bun:test";

const { ModelList } = await import("./model-list");
const { harnessModelsQueryOptions } = await import("@/queries/agents/harness/models");

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(window, "substrateHarness");
});

const catalog = (id: string): HarnessModelCatalog => ({
  harness: "codex",
  status: "ready",
  models: [{ id, name: id }],
});

test("the model list pins background results until a manual refresh finishes", async () => {
  let response = Promise.withResolvers<HarnessModelCatalog>();
  const bridge = {
    synchronize: async () => ({ organizationId: "org" }),
    status: async () => ({ connected: true, organizationId: "org", harnesses: [] }),
    listModels: () => response.promise,
  };
  Object.defineProperty(window, "substrateHarness", { configurable: true, value: bridge });
  const { Providers, client } = await appProviders({
    scope: { organizationId: "org", userId: "user" },
  });
  const options = harnessModelsQueryOptions("user", "org", "codex");
  const view = render(
    <Providers>
      <ModelList local harness="codex" model={undefined} onSelect={() => {}} />
    </Providers>,
  );
  try {
    expect(view.getByText("Loading Codex models")).toBeDefined();
    await act(async () => response.resolve(catalog("first")));
    await waitFor(() => expect(view.getByRole("option", { name: "first" })).toBeDefined());
    expect(view.queryByText("Loading Codex models")).toBeNull();

    response = Promise.withResolvers<HarnessModelCatalog>();
    await act(async () => {
      const refresh = client.refetchQueries({ queryKey: options.queryKey });
      response.resolve(catalog("background"));
      await refresh;
    });
    expect(view.getByRole("option", { name: "first" })).toBeDefined();
    expect(view.queryByRole("option", { name: "background" })).toBeNull();

    response = Promise.withResolvers<HarnessModelCatalog>();
    await act(async () => {
      fireEvent.click(view.getByRole("button", { name: "Refresh models" }));
    });
    await waitFor(() =>
      expect(view.getByRole("button", { name: "Refresh models" })).toHaveProperty("disabled", true),
    );
    expect(view.getByRole("option", { name: "first" })).toBeDefined();
    expect(view.queryByText("Loading Codex models")).toBeNull();

    await act(async () => response.resolve(catalog("manual")));
    await waitFor(() => expect(view.getByRole("option", { name: "manual" })).toBeDefined());
    expect(view.queryByRole("option", { name: "first" })).toBeNull();
    expect(view.getByRole("button", { name: "Refresh models" })).toHaveProperty("disabled", false);
  } finally {
    response.resolve(catalog("cleanup"));
    await act(async () => {
      cleanup();
      client.clear();
    });
  }
});
