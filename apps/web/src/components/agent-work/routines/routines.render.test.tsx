import type { AgentRoutineView } from "@substrate/contracts/agent-work";

import type { ReactNode } from "react";

import { appProviders } from "@/components/test-support";
import type { ActionPrompt } from "@/lib/agents/action-prompt";
import { expect, mock, test } from "bun:test";
const { act, fireEvent, render, waitFor } = await import("@testing-library/react");
const { Button } = await import("@/components/ui/button");
const { routinesOptions } = await import("@/queries/agent-work/server");
const actions = {
  create: { mutate: mock(), reset: mock(), isPending: false, error: null },
  update: { mutate: mock(), reset: mock(), isPending: false, error: null },
  remove: { mutate: mock(), reset: mock(), isPending: false, error: null },
};
await mock.module("@/queries/agent-work/mutations", () => ({
  useApproveRoutine: () => ({ isPending: false, mutate: mock() }),
  useRoutineActions: () => actions,
  useUpdateRoutine: () => ({ isPending: false, mutate: mock() }),
}));
const askAgent = mock((_: ActionPrompt, fallback: () => void) => fallback());
await mock.module("@/components/agents/prompts/use-agent-action", () => ({
  useAgentAction: () => askAgent,
}));
const router = await import("@tanstack/react-router");
await mock.module("@tanstack/react-router", () => ({
  ...router,
  Link: ({ children }: { children: ReactNode }) => <a>{children}</a>,
}));
const ui = await import("../work-ui");
await mock.module("../work-ui", () => ({
  ...ui,
  AutomationShell: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
await mock.module("@/components/feedback/dialogs/form-dialog", () => ({
  FormDialog: ({
    title,
    saveLabel,
    disabled,
    error,
    onSubmit,
    children,
  }: {
    title: string;
    saveLabel: string;
    disabled?: boolean;
    error?: string;
    onSubmit: () => void;
    children: ReactNode;
  }) => (
    <form
      aria-label={title}
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      {children}
      {error && <p role="alert">{error}</p>}
      <Button type="submit" disabled={disabled}>
        {saveLabel}
      </Button>
    </form>
  ),
}));
const { Routines } = await import("./routines");
const routine: AgentRoutineView = {
  id: "routine",
  userAgentId: "agent",
  name: "Digest",
  prompt: "Summarize the inbox",
  cron: "0 9 * * *",
  timezone: "UTC",
  revision: 1,
  approvedRevision: 1,
  destination: { conversationId: "dm", threadId: null },
  catchUp: "latest",
  enabled: true,
  expiresAt: null,
  maxRuns: null,
  runsStarted: 0,
  nextFireAt: null,
  lastFiredAt: null,
  createdAt: "2026-11-01T00:00:00Z",
};

test("a remotely deleted routine keeps edit identity and cannot be created from its retained draft", async () => {
  actions.create.mutate.mockClear();
  actions.update.mutate.mockClear();
  const { Providers, client } = await appProviders({
    scope: { organizationId: "org", userId: "user" },
  });
  const key = routinesOptions("user", "org", "agent").queryKey;
  client.setQueryData(key, [routine]);
  client.setDefaultOptions({ queries: { staleTime: Infinity, retry: false } });
  const view = render(
    <Providers>
      <Routines agentId="agent" name="Agent" />
    </Providers>,
  );
  try {
    fireEvent.click(view.getByRole("button", { name: "Edit Digest" }));
    expect(askAgent.mock.calls[0]?.[0].ownAgentId).toBe(routine.userAgentId);
    fireEvent.change(view.getByRole("textbox", { name: "Name" }), {
      target: { value: "Local digest" },
    });
    fireEvent.submit(view.getByRole("form", { name: "Edit Digest" }));
    await waitFor(() => expect(actions.update.mutate).toHaveBeenCalledTimes(1));
    expect(actions.update.mutate.mock.calls[0]?.[0]).toMatchObject({
      routineId: routine.id,
      changes: { name: "Local digest" },
    });
    await act(async () => {
      client.setQueryData(key, []);
    });
    await waitFor(() => expect(view.queryByRole("button", { name: "Edit Digest" })).toBeNull());
    expect(view.getByDisplayValue("Local digest")).toBeDefined();
    expect(view.getByDisplayValue("Summarize the inbox")).toBeDefined();
    expect(view.queryByRole("button", { name: "Create routine" })).toBeNull();
    fireEvent.submit(view.getByRole("form", { name: /Edit/ }));
    expect(actions.create.mutate).not.toHaveBeenCalled();
    expect(actions.update.mutate).toHaveBeenCalledTimes(1);
    expect(view.getByRole("alert").textContent).toContain("no longer available");
  } finally {
    view.unmount();
    client.clear();
  }
});
