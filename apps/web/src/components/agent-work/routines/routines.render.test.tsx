import type { AgentActivityView, AgentRoutineView } from "@substrate/contracts/agent-work";

import type { ReactNode } from "react";

import { appProviders } from "@/components/test-support";
import { turn } from "@/lib/agent-work/test-support";
import { expect, mock, test } from "bun:test";
const { act, fireEvent, render, waitFor } = await import("@testing-library/react");
const { Button } = await import("@/components/ui/button");
const { routinesOptions, routineOverviewOptions } = await import("@/queries/agent-work/server");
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
const askAgent = mock();
await mock.module("@/components/agents/prompts/use-agent-action", () => ({
  useAgentAction: () => askAgent,
}));
const router = await import("@tanstack/react-router");
await mock.module("@tanstack/react-router", () => ({
  ...router,
  Link: ({ children, "aria-label": label }: { children: ReactNode; "aria-label"?: string }) => (
    <a href="/agents" aria-label={label}>
      {children}
    </a>
  ),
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

test("pending routines require review and can be sent to the owning agent for changes", async () => {
  const { Providers, client } = await appProviders({
    scope: { organizationId: "org", userId: "user" },
  });
  client.setDefaultOptions({ queries: { staleTime: Infinity, retry: false } });
  client.setQueryData(routinesOptions("user", "org", "agent").queryKey, [
    { ...routine, approvedRevision: null },
  ]);
  client.setQueryData(routineOverviewOptions("user", "org", ["agent"]).queryKey, {
    pages: [],
    pageParams: [],
  });
  const view = render(
    <Providers>
      <Routines agentId="agent" name="Agent" />
    </Providers>,
  );
  try {
    expect(view.getByRole("link", { name: "Review Digest" })).toBeDefined();
    expect(view.queryByRole("button", { name: "Approve Digest" })).toBeNull();
    expect(view.queryByRole("switch")).toBeNull();
    fireEvent.keyDown(view.getByRole("button", { name: "Actions for Digest" }), { key: "Enter" });
    fireEvent.click(await view.findByRole("menuitem", { name: "Ask agent to edit" }));
    expect(askAgent.mock.calls[0]?.[0]).toMatchObject({ ownAgentId: routine.userAgentId });
  } finally {
    view.unmount();
    client.clear();
  }
});

test("shows only visible results from this revision and saves the remaining daily checks", async () => {
  actions.update.mutate.mockClear();
  const { Providers, client } = await appProviders({
    scope: { organizationId: "org", userId: "user" },
  });
  client.setDefaultOptions({ queries: { staleTime: Infinity, retry: false } });
  client.setQueryData(routinesOptions("user", "org", "agent").queryKey, [
    { ...routine, cron: "0 9,12,15,18 * * *" },
  ]);
  const completed = turn({
    sessionKind: "routine",
    sessionKey: "routine:routine:1",
    status: "completed",
  });
  const activity: AgentActivityView = {
    sessions: [],
    queue: [],
    subjects: {},
    nextCursor: null,
    refreshInMs: null,
    currentTurns: [],
    turns: [
      { ...completed, id: "hidden", placeVisible: false, status: "failed" },
      { ...completed, id: "old", sessionKey: "routine:routine:2", status: "failed" },
      completed,
    ],
  };
  client.setQueryData(routineOverviewOptions("user", "org", ["agent"]).queryKey, {
    pages: [[{ agentId: "agent", activity }]],
    pageParams: [undefined],
  });
  const view = render(
    <Providers>
      <Routines agentId="agent" name="Agent" />
    </Providers>,
  );
  try {
    expect(view.getByText(/^Completed ·/)).toBeDefined();
    expect(view.queryByText(routine.prompt)).toBeNull();
    fireEvent.keyDown(view.getByRole("button", { name: "Actions for Digest" }), { key: "Enter" });
    fireEvent.click(await view.findByRole("menuitem", { name: "Edit routine" }));
    fireEvent.click(view.getByRole("button", { name: "Remove time 2" }));
    fireEvent.submit(view.getByRole("form", { name: "Edit Digest" }));
    await waitFor(() =>
      expect(actions.update.mutate.mock.calls[0]?.[0]).toMatchObject({
        routineId: routine.id,
        changes: { cron: "0 9,15,18 * * *", prompt: routine.prompt },
      }),
    );
  } finally {
    view.unmount();
    client.clear();
  }
});

test("a remotely deleted routine keeps edit identity and cannot be created from its retained draft", async () => {
  actions.create.mutate.mockClear();
  actions.update.mutate.mockClear();
  const { Providers, client } = await appProviders({
    scope: { organizationId: "org", userId: "user" },
  });
  const key = routinesOptions("user", "org", "agent").queryKey;
  client.setQueryData(key, [routine]);
  client.setQueryData(routineOverviewOptions("user", "org", ["agent"]).queryKey, {
    pages: [],
    pageParams: [],
  });
  client.setDefaultOptions({ queries: { staleTime: Infinity, retry: false } });
  const view = render(
    <Providers>
      <Routines agentId="agent" name="Agent" />
    </Providers>,
  );
  try {
    fireEvent.keyDown(view.getByRole("button", { name: "Actions for Digest" }), { key: "Enter" });
    fireEvent.click(await view.findByRole("menuitem", { name: "Edit routine" }));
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
    await waitFor(() =>
      expect(view.queryByRole("button", { name: "Actions for Digest" })).toBeNull(),
    );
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
