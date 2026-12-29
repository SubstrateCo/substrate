import { advanceTimersAsync } from "@substrate/contracts/testing/timers";

import { appProviders } from "@/components/test-support";
import type { ShareDraft } from "@/lib/sharing/store";
import { expect, mock, test, vi } from "bun:test";
const { act, fireEvent, render, waitFor } = await import("@testing-library/react");
const { Textarea } = await import("@/components/ui/textarea");
const { Button } = await import("@/components/ui/button");
const saved = mock(async (_id: string, _userId: string, _body: string) => {});
await mock.module("@/lib/sharing/browser-store", () => ({ shareDrafts: { saveBody: saved } }));
const router = await import("@tanstack/react-router");
await mock.module("@tanstack/react-router", () => ({ ...router, useNavigate: () => () => {} }));
const activate = mock(async () => {});
await mock.module("@/queries/organizations/selection-mutations", () => ({
  useActivateOrganization: () => ({ mutateAsync: activate }),
}));
await mock.module("@/queries/organizations/options", () => ({
  organizationsQueryOptions: () => ({
    queryKey: ["organizations"],
    queryFn: async () => [
      { id: "org", name: "Workspace", slug: "workspace", createdAt: new Date(0) },
    ],
  }),
}));
const channels = ["first", "second"].map((id) => ({
  id,
  name: id,
  kind: "channel",
  joined: true,
  canPost: true,
  organizationId: "org",
  conversationId: id,
}));
await mock.module("@/queries/messaging/options", () => ({
  conversationsQueryOptions: (id: string) => ({
    queryKey: ["channels", id],
    queryFn: async () => channels,
  }),
}));
await mock.module("@/queries/sharing/options", () => ({
  recentShareChannelsQueryOptions: () => ({ queryKey: ["recent"], queryFn: async () => channels }),
}));
const { organizationsQueryOptions } = await import("@/queries/organizations/options");
await mock.module("./share-form", () => ({
  ShareForm: ({
    body,
    onBodyChange,
    onSwitch,
    conversationId,
    canSend,
    pending,
    error,
  }: React.ComponentProps<typeof import("./share-form").ShareForm>) => (
    <>
      <Textarea
        aria-label="Body"
        value={body}
        disabled={pending}
        onChange={(event) => onBodyChange(event.target.value)}
      />
      <Button disabled={pending} onClick={onSwitch}>
        Switch
      </Button>
      <Button disabled={!canSend}>Send to {conversationId}</Button>
      {error?.message}
    </>
  ),
}));
const { ShareDestination } = await import("./share-destination");
const draft: ShareDraft = {
  id: "draft",
  userId: "user",
  body: "A",
  expiresAt: Date.now() + 60_000,
  submission: null,
  receipt: null,
};

test("losing posting access blocks sending without switching to another recent channel", async () => {
  const { Providers, client } = await appProviders();
  const view = render(
    <Providers>
      <ShareDestination draft={draft} userId="user" activeOrganizationId="org" />
    </Providers>,
  );
  try {
    const blocked = () =>
      view.getByRole("button", { name: "Send to first" }).hasAttribute("disabled");
    await waitFor(() => expect(blocked()).toBe(false));
    client.setQueryData(
      ["channels", "org"],
      channels.map((channel) => ({
        ...channel,
        canPost: channel.id !== "first",
      })),
    );
    await waitFor(() => expect(blocked()).toBe(true));
  } finally {
    view.unmount();
    client.clear();
  }
});

test("reverting after a failed workspace switch replaces the body saved before activation", async () => {
  saved.mockClear();
  activate.mockRejectedValueOnce(new Error("Switch failed"));
  const { Providers, client } = await appProviders();
  const view = render(
    <Providers>
      <ShareDestination draft={draft} userId="user" />
    </Providers>,
  );
  try {
    const input = await view.findByRole("textbox", { name: "Body" });
    fireEvent.change(input, { target: { value: "B" } });
    fireEvent.click(view.getByRole("button", { name: "Switch" }));
    await view.findByText("Switch failed");
    vi.useFakeTimers();
    fireEvent.change(input, { target: { value: "A" } });
    await act(() => advanceTimersAsync(300));
    expect(saved.mock.calls.map((call) => call[2])).toEqual(["B", "A"]);
  } finally {
    view.unmount();
    client.clear();
    vi.useRealTimers();
  }
});

test("reverting to the initial share body autosaves after an earlier autosave without blur", async () => {
  saved.mockClear();
  const { Providers, client } = await appProviders();
  client.setQueryData(organizationsQueryOptions().queryKey, [
    { id: "org", name: "Workspace", slug: "workspace", createdAt: new Date(0) },
  ]);
  const view = render(
    <Providers>
      <ShareDestination draft={draft} userId="user" />
    </Providers>,
  );
  vi.useFakeTimers();
  try {
    fireEvent.change(view.getByRole("textbox", { name: "Body" }), { target: { value: "B" } });
    await act(() => advanceTimersAsync(300));
    expect(saved.mock.calls.map((call) => call[2])).toEqual(["B"]);
    fireEvent.change(view.getByRole("textbox", { name: "Body" }), { target: { value: "A" } });
    await act(() => advanceTimersAsync(300));
    expect(saved.mock.calls.map((call) => call[2])).toEqual(["B", "A"]);
  } finally {
    view.unmount();
    client.clear();
    vi.useRealTimers();
  }
});

test("a revert typed during a share autosave is persisted after the pending write", async () => {
  saved.mockClear();
  const pending = Promise.withResolvers<void>();
  saved.mockImplementationOnce(() => pending.promise);
  const { Providers, client } = await appProviders();
  client.setQueryData(organizationsQueryOptions().queryKey, [
    { id: "org", name: "Workspace", slug: "workspace", createdAt: new Date(0) },
  ]);
  const view = render(
    <Providers>
      <ShareDestination draft={draft} userId="user" />
    </Providers>,
  );
  vi.useFakeTimers();
  try {
    fireEvent.change(view.getByRole("textbox", { name: "Body" }), { target: { value: "B" } });
    await act(() => advanceTimersAsync(300));
    fireEvent.change(view.getByRole("textbox", { name: "Body" }), { target: { value: "A" } });
    await act(async () => {
      pending.resolve();
    });
    await act(() => advanceTimersAsync(300));
    expect(saved.mock.calls.map((call) => call[2])).toEqual(["B", "A"]);
  } finally {
    pending.resolve();
    view.unmount();
    client.clear();
    vi.useRealTimers();
  }
});
