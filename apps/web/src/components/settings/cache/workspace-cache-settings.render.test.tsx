import "@/components/test-support";
import { QueryClient, QueryClientProvider, onlineManager } from "@tanstack/react-query";

import { act, fireEvent, render, waitFor, within } from "@testing-library/react";
import { expect, mock, test } from "bun:test";

const attempts: { organizationId: string; domain?: string; mutations: number }[] = [];
let mediaAttempts = 0;
let desktop = true;
let recovered = false;
await mock.module("@/queries/workspace-cache", () => ({
  recoverDeviceCache: async () => {
    recovered = true;
  },
  clearDownloadedMedia: async () => {
    mediaAttempts += 1;
    if (mediaAttempts === 1) throw new Error("Cache busy");
  },
  workspaceCacheAvailable: () => desktop,
  workspaceCacheStats: async () => ({
    messaging: recovered ? 0 : 2048,
    projects: recovered ? 0 : 1024,
    available: true,
  }),
  refreshWorkspaceCache: async (client: QueryClient, organizationId: string, domain?: string) => {
    attempts.push({ organizationId, domain, mutations: client.isMutating() });
    if (!onlineManager.isOnline()) throw new Error("Connect to refresh saved data.");
    if (client.isMutating()) throw new Error("Wait for pending changes to finish.");
  },
}));

const { WorkspaceCacheSettings } = await import("./workspace-cache-settings");

test("device recovery refreshes storage sizes if the user declines reload after clearing", async () => {
  const client = new QueryClient();
  const ui = render(
    <QueryClientProvider client={client}>
      <WorkspaceCacheSettings organizationId="workspace-a" />
    </QueryClientProvider>,
  );
  try {
    await ui.findByText("3 KB cached");
    fireEvent.click(ui.getByRole("button", { name: "Reset and reload" }));
    await waitFor(() => expect(ui.queryByText("0 B cached")).not.toBeNull());
  } finally {
    recovered = false;
    ui.unmount();
    client.clear();
  }
});

test("without a desktop bridge users can still repair in-memory messaging data", async () => {
  desktop = false;
  attempts.length = 0;
  const client = new QueryClient();
  const view = render(
    <QueryClientProvider client={client}>
      <WorkspaceCacheSettings organizationId="org" />
    </QueryClientProvider>,
  );
  try {
    expect(view.queryByText("Check storage")).toBeNull();
    fireEvent.click(view.getByRole("button", { name: "Clear messaging cache" }));
    fireEvent.click(await view.findByRole("button", { name: "Clear cache" }));
    await waitFor(() =>
      expect(attempts).toEqual([{ organizationId: "org", domain: "messaging", mutations: 0 }]),
    );
  } finally {
    desktop = true;
    view.unmount();
    client.clear();
  }
});

test("an offline clear can retry for the same workspace without blocking itself as a mutation", async () => {
  attempts.length = 0;
  const wasOnline = onlineManager.isOnline();
  onlineManager.setOnline(false);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const ui = render(
    <QueryClientProvider client={client}>
      <WorkspaceCacheSettings organizationId="workspace-a" />
    </QueryClientProvider>,
  );
  try {
    await waitFor(() => {
      expect(
        ui.getByRole("button", { name: "Clear projects cache" }).hasAttribute("disabled"),
      ).toBe(false);
    });
    await act(async () => {
      fireEvent.click(ui.getByRole("button", { name: "Clear projects cache" }));
    });
    await act(async () => {
      fireEvent.click(ui.getByRole("button", { name: /^Clear cache$/ }));
    });
    await waitFor(() =>
      expect(ui.queryByRole("button", { name: "Try again" }) !== null).toBe(true),
    );
    expect(attempts).toEqual([{ organizationId: "workspace-a", domain: "projects", mutations: 0 }]);
    await act(async () => onlineManager.setOnline(true));
    await act(async () => {
      fireEvent.click(ui.getByRole("button", { name: "Try again" }));
    });
    await waitFor(() => expect(ui.queryByRole("dialog") === null).toBe(true));
    expect(attempts).toEqual([
      { organizationId: "workspace-a", domain: "projects", mutations: 0 },
      { organizationId: "workspace-a", domain: "projects", mutations: 0 },
    ]);
  } finally {
    ui.unmount();
    client.clear();
    onlineManager.setOnline(wasOnline);
  }
});

test("retrying device-wide image cleanup does not clear workspace records", async () => {
  attempts.length = 0;
  mediaAttempts = 0;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const ui = render(
    <QueryClientProvider client={client}>
      <WorkspaceCacheSettings organizationId="workspace-a" />
    </QueryClientProvider>,
  );
  try {
    await act(async () => {
      fireEvent.click(ui.getByRole("button", { name: "Clear downloads" }));
    });
    await act(async () => {
      fireEvent.click(
        within(ui.getByRole("dialog")).getByRole("button", { name: "Clear downloaded images" }),
      );
    });
    await waitFor(() =>
      expect(ui.queryByRole("button", { name: "Try again" }) !== null).toBe(true),
    );
    expect(mediaAttempts).toBe(1);
    await act(async () => {
      fireEvent.click(ui.getByRole("button", { name: "Try again" }));
    });
    await waitFor(() => expect(ui.queryByRole("dialog") === null).toBe(true));
    expect(mediaAttempts).toBe(2);
    expect(attempts).toEqual([]);
  } finally {
    ui.unmount();
    client.clear();
  }
});
