import type { LibraryRecord, ListLibrary } from "@substrate/contracts/files/library";
import type { WorkspaceLabel } from "@substrate/contracts/labels";

import type { ReactNode } from "react";

import { appProviders } from "@/components/test-support";
import { act, fireEvent, render, waitFor } from "@testing-library/react";
import { expect, mock, test } from "bun:test";

let desktop = true;
const media = await import("@/hooks/media/use-media-query");
await mock.module("@/hooks/media/use-media-query", () => ({
  ...media,
  useMinWidth: () => desktop,
}));
const router = await import("@tanstack/react-router");
await mock.module("@tanstack/react-router", () => ({
  ...router,
  useNavigate: () => () => {},
  Link: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}));
const preferences = await import("@/lib/device-preferences");
await mock.module("@/lib/device-preferences", () => ({
  ...preferences,
  usePreference: () => "list",
}));
const api = await import("@/api/files/library");
let later = Promise.withResolvers<{ items: []; nextCursor: null }>();
const item: LibraryRecord = {
  entityId: "00000000-0000-4000-8000-000000000001",
  entityType: "file",
  name: "report.md",
  parentFolderId: null,
  accessEntityId: "00000000-0000-4000-8000-000000000001",
  level: "edit",
  archived: false,
  contentType: "text/markdown",
  size: 3,
  file: { type: "file_record", recordId: "00000000-0000-4000-8000-000000000001" },
  createdAt: "2026-12-10T09:00:00.000Z",
  updatedAt: "2026-12-17T09:00:00.000Z",
};
const reads = mock(async (_org: string, input: ListLibrary) =>
  input.cursor
    ? later.promise
    : { items: [item], nextCursor: "00000000-0000-4000-8000-000000000002" },
);
await mock.module("@/api/files/library", () => ({ ...api, listFileRecords: reads }));
const labels = await import("@/api/labels");
await mock.module("@/api/labels", () => ({ ...labels, listLabels: async () => [] }));
const attachments = await import("@/api/files/attachments");
await mock.module("@/api/files/attachments", () => ({
  ...attachments,
  getStorageUsage: async () => null,
}));
await mock.module("./files-breadcrumbs", () => ({ FilesBreadcrumbs: () => null }));
const { FilesWorkspace } = await import("./files-workspace");

test("label filters search nested files and show the matching label on a result", async () => {
  const label: WorkspaceLabel = { id: crypto.randomUUID(), name: "Approved", color: "#008800" };
  reads.mockResolvedValueOnce({ items: [{ ...item, labels: [label] }], nextCursor: item.entityId });
  const Providers = await appProviders({ scope: { userId: "user", organizationId: "org" } });
  const view = render(
    <Providers>
      <FilesWorkspace view="all" query="" labelIds={[label.id]} />
    </Providers>,
  );
  try {
    await view.findByText("report.md");
    expect(reads.mock.lastCall?.[1]).toMatchObject({
      labelIds: [label.id],
      parentFolderId: undefined,
    });
    expect(view.getByText("Approved")).toBeTruthy();
  } finally {
    view.unmount();
    Providers.client.clear();
  }
});

test.each([
  [true, false],
  [true, true],
  [false, false],
  [false, true],
] as const)(
  "file navigation blocks repeated Next and retains Previous after empty or failed pages (desktop=%s, failure=%s)",
  async (wide, failure) => {
    desktop = wide;
    later = Promise.withResolvers();
    reads.mockClear();
    const Providers = await appProviders({ scope: { userId: "user", organizationId: "org" } });
    const view = render(
      <Providers>
        <FilesWorkspace view="all" query="" />
      </Providers>,
    );
    try {
      const next = await view.findByRole("button", { name: "Next page" });
      await waitFor(() => expect(next.hasAttribute("disabled")).toBe(false));
      fireEvent.click(next);
      await waitFor(() => expect(reads).toHaveBeenCalledTimes(2));
      expect(view.getByText("report.md")).toBeTruthy();
      expect(view.getByRole("button", { name: "Next page" }).hasAttribute("disabled")).toBe(true);
      fireEvent.click(view.getByRole("button", { name: "Next page" }));
      expect(reads).toHaveBeenCalledTimes(2);
      await act(async () => {
        if (failure) later.reject(new Error("Page unavailable"));
        else later.resolve({ items: [], nextCursor: null });
      });
      await waitFor(() =>
        expect(view.getByRole("button", { name: "Previous page" }).hasAttribute("disabled")).toBe(
          false,
        ),
      );
      fireEvent.click(view.getByRole("button", { name: "Previous page" }));
      await view.findByText("Page 1");
    } finally {
      view.unmount();
      Providers.client.clear();
    }
  },
);
