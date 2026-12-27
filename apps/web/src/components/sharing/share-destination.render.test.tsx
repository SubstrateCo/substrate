import { advanceTimersAsync } from "@substrate/contracts/testing/timers";

import { appProviders } from "@/components/test-support";
import type { ShareDraft } from "@/lib/sharing/store";
import { expect, mock, test, vi } from "bun:test";
const { act, fireEvent, render } = await import("@testing-library/react");
const { Textarea } = await import("@/components/ui/textarea");
const saved = mock(async (_id: string, _userId: string, _body: string) => {});
await mock.module("@/lib/sharing/browser-store", () => ({ shareDrafts: { saveBody: saved } }));
const router = await import("@tanstack/react-router");
await mock.module("@tanstack/react-router", () => ({ ...router, useNavigate: () => () => {} }));
await mock.module("@/queries/organizations/selection-mutations", () => ({
  useActivateOrganization: () => ({ mutateAsync: async () => {} }),
}));
await mock.module("@/queries/organizations/options", () => ({
  organizationsQueryOptions: () => ({
    queryKey: ["organizations"],
    queryFn: async () => [
      { id: "org", name: "Workspace", slug: "workspace", createdAt: new Date(0) },
    ],
  }),
}));
await mock.module("@/queries/sharing/options", () => ({
  recentShareChannelsQueryOptions: () => ({ queryKey: ["recent"], queryFn: async () => [] }),
}));
const { organizationsQueryOptions } = await import("@/queries/organizations/options");
await mock.module("./share-form", () => ({
  ShareForm: ({ body, onBodyChange }: { body: string; onBodyChange: (value: string) => void }) => (
    <Textarea
      aria-label="Body"
      value={body}
      onChange={(event) => onBodyChange(event.target.value)}
    />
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
