import "@/components/test-support";
import { afterEach, expect, mock, test } from "bun:test";

const { cleanup, fireEvent, render } = await import("@testing-library/react");
const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
const { WorkspaceScopeContext } = await import("@/components/workspace/workspace-scope-context");
const save = mock(() => {});
await mock.module("@/queries/agents/mutations", () => ({
  useAgentMutations: () => ({ save: { mutate: save, isPending: false, error: null } }),
}));
await mock.module("@/components/agents/runtime/use-harness-readiness", () => ({
  useRuntimeSelection: () => ({
    readiness: { codex: "desktop-required" },
    harness: "codex",
    models: [],
    selectHarness: () => {},
    setModel: () => {},
  }),
}));
await mock.module("@/components/agents/runtime/runtime-choice", () => ({
  RuntimeModelFields: () => null,
}));
const { useNewAgentWizard } = await import("./new-agent-wizard");
const { queryKeys } = await import("@/queries/keys");

afterEach(() => {
  cleanup();
  save.mockClear();
});

function Wizard() {
  const wizard = useNewAgentWizard(() => {});
  return (
    <form {...wizard.formProps}>
      {wizard.fields}
      {wizard.submit}
    </form>
  );
}

function fixture(devices: { id: string; name: string; current: boolean }[]) {
  const client = new QueryClient({
    defaultOptions: { queries: { staleTime: Infinity, retry: false } },
  });
  client.setQueryData(queryKeys.agentDevices("user"), devices);
  return render(
    <QueryClientProvider client={client}>
      <WorkspaceScopeContext value={{ userId: "user", organizationId: "org" }}>
        <Wizard />
      </WorkspaceScopeContext>
    </QueryClientProvider>,
  );
}

test("a browser without a registered desktop cannot advance harness-agent setup", () => {
  const view = fixture([]);
  const next = view.getByRole("button", { name: "Next: Model" });
  expect(next.hasAttribute("disabled")).toBe(true);
  fireEvent.submit(next.closest("form")!);
  expect(view.getByRole("button", { name: "Next: Model" })).toBeDefined();
  expect(save).not.toHaveBeenCalled();
});

test("remote harness-agent setup requires selecting a registered desktop", () => {
  const view = fixture([{ id: "home", name: "Home desktop", current: false }]);
  expect(view.getByRole("button", { name: "Next: Model" }).hasAttribute("disabled")).toBe(true);
  fireEvent.click(view.getByRole("combobox", { name: "Home desktop" }));
  fireEvent.click(view.getByRole("option", { name: /Home desktop/ }));
  expect(view.getByRole("button", { name: "Next: Model" }).hasAttribute("disabled")).toBe(false);
});
