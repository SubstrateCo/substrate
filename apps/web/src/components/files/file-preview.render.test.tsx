import "@/components/test-support";
import type { LibraryRecord } from "@substrate/contracts/files/library";

import type { ReactNode } from "react";

import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, expect, mock, test } from "bun:test";

const eligibilityReads: string[] = [];
const text = "Text supplied by the authorized preview endpoint.";
const previews = new Map([
  ["text", { text, truncated: true, image: false }],
  ["image", { text: null, truncated: false, image: true }],
  [
    "markdown",
    { text: "# Release notes\n\nRead **before shipping**.", truncated: false, image: false },
  ],
]);
const api = { ...(await import("@/api/files/library")) };
await mock.module("@/api/files/library", () => ({
  ...api,
  getFilePreview: async (org: string, recordId: string) => {
    eligibilityReads.push(`${org}:${recordId}`);
    return previews.get(recordId) ?? { text: null, truncated: false, image: false };
  },
}));
await mock.module("@/components/workspace/workspace-scope-context", () => ({
  useWorkspaceScope: () => ({ organizationId: "org", userId: "viewer" }),
}));
await mock.module("@/components/records/related/related-panel", () => ({
  RelatedPanel: () => null,
}));
await mock.module("@/components/records/activity/record-activity", () => ({
  RecordActivity: () => null,
}));
await mock.module("@/components/records/detail/record-detail-layout", () => ({
  RecordActionsMenu: () => null,
  RecordDetailLayout: ({
    children,
    properties,
  }: {
    children: ReactNode;
    properties: ReactNode;
  }) => (
    <section>
      {properties}
      {children}
    </section>
  ),
  RecordDetailLoading: () => <p>Loading file</p>,
}));
const router = { ...(await import("@tanstack/react-router")) };
await mock.module("@tanstack/react-router", () => ({
  ...router,
  Link: ({ children }: { children: ReactNode }) => <a>{children}</a>,
}));
const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
const { TooltipProvider } = await import("@/components/ui/tooltip");
const { fileRecordOptions } = await import("@/queries/files/library");
const { FileDetail } = await import("./file-detail");
const { FileVideoLink } = await import("./file-video-link");

afterEach(async () => {
  cleanup();
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  eligibilityReads.length = 0;
});

function open(
  id: string,
  contentType: NonNullable<LibraryRecord["contentType"]>,
  fromFolder = false,
) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  const record: LibraryRecord = {
    entityId: id,
    entityType: "file",
    name: `${id}.file`,
    parentFolderId: null,
    accessEntityId: id,
    level: "view",
    archived: false,
    contentType,
    size: 400_000,
    file: { type: "file_record", recordId: id },
    createdAt: "2026-12-10T09:00:00.000Z",
    updatedAt: "2026-12-10T09:00:00.000Z",
  };
  client.setQueryData(fileRecordOptions("org", id).queryKey, record);
  const view = render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        {fromFolder ? (
          <FileVideoLink organizationId="org" item={record} />
        ) : (
          <FileDetail recordId={id} />
        )}
      </TooltipProvider>
    </QueryClientProvider>,
  );
  return {
    view,
    updateRecord(change: Partial<LibraryRecord>) {
      client.setQueryData(fileRecordOptions("org", id).queryKey, { ...record, ...change });
    },
    close() {
      view.unmount();
      client.clear();
    },
  };
}

test("file-preview budget uses the authorized image URL without a JSON eligibility read", async () => {
  const s = open("image", "image/png");
  try {
    await waitFor(() =>
      expect(s.view.queryByRole("img")?.getAttribute("src")).toBe(
        api.fileImageUrl("org", "image", "2026-12-10T09:00:00.000Z"),
      ),
    );
    expect(eligibilityReads).toEqual([]);
    fireEvent.error(s.view.getByRole("img"));
    expect(s.view.getByText("Preview unavailable")).toBeTruthy();
  } finally {
    s.close();
  }
});

test("overwriting an open image changes its URL instead of reusing cached bytes", async () => {
  const s = open("image", "image/png");
  try {
    const image = await s.view.findByRole("img");
    const previous = image.getAttribute("src");
    await act(async () => {
      s.updateRecord({ updatedAt: "2026-12-17T09:00:00.000Z" });
    });
    await waitFor(() => expect(s.view.getByRole("img").getAttribute("src")).not.toBe(previous));
    const url = new URL(s.view.getByRole("img").getAttribute("src")!, "https://substrate.test");
    expect(url.searchParams.get("version")).toBe("2026-12-17T09:00:00.000Z");
    expect(eligibilityReads).toEqual([]);
  } finally {
    s.close();
  }
});

test("file-preview reads and shows the server text with its truncation notice", async () => {
  const s = open("text", "text/plain");
  try {
    await waitFor(() =>
      expect(s.view.getByText("Preview truncated. Download the full file.")).toBeTruthy(),
    );
    expect(eligibilityReads).toEqual(["org:text"]);
    expect(s.view.getByText(text).textContent).toBe(text);
    expect(s.view.queryByRole("img")).toBeNull();
  } finally {
    s.close();
  }
});

test("file-preview budget rejects unsupported image metadata without an eligibility read", async () => {
  const s = open("unsupported", "image/svg+xml");
  try {
    await waitFor(() => expect(s.view.getByText("Preview unavailable")).toBeTruthy());
    expect(s.view.queryByRole("img")).toBeNull();
    expect(eligibilityReads).toEqual([]);
  } finally {
    s.close();
  }
});

test("Markdown files open a formatted preview instead of a source-code block", async () => {
  const s = open("markdown", "text/markdown");
  try {
    expect(await s.view.findByRole("heading", { name: "Release notes" })).toBeTruthy();
    expect(s.view.getByRole("link", { name: "Download" }).getAttribute("href")).toBe(
      api.fileDownloadUrl("org", "markdown"),
    );
  } finally {
    s.close();
  }
});

test("folder playback loads video only on Play and releases it on close", async () => {
  const s = open("clip", "video/mp4", true);
  try {
    expect(s.view.queryByLabelText("clip.file")).toBeNull();
    fireEvent.click(s.view.getByRole("link", { name: "Play clip.file" }));
    const player = await s.view.findByLabelText("clip.file", { selector: "video" });
    expect(player.getAttribute("src")).toBe(api.filePlaybackUrl("org", "clip"));
    expect(player.hasAttribute("autoplay")).toBe(true);
    fireEvent.keyDown(player, { key: "Escape" });
    await waitFor(() => expect(player.hasAttribute("src")).toBe(false));
  } finally {
    s.close();
  }
});

test.each([
  ["audio", "audio/mpeg"],
  ["video", "video/mp4"],
] as const)(
  "a %s file opens a seekable player without a JSON eligibility read",
  async (kind, type) => {
    const s = open(kind, type);
    try {
      const player = s.view.getByLabelText(`${kind}.file`);
      expect(player.tagName.toLowerCase()).toBe(kind);
      if (kind === "video") expect(player.hasAttribute("controls")).toBe(true);
      else {
        expect(s.view.getByRole("button", { name: "Play audio.file" })).toBeTruthy();
        expect(s.view.getByRole("slider", { name: "Seek audio.file" })).toBeTruthy();
      }
      expect(player.getAttribute("preload")).toBe("metadata");
      expect(player.getAttribute("src")).toContain("/playback?");
      expect(eligibilityReads).toEqual([]);
      fireEvent.error(player);
      expect(
        s.view.getByText("This file could not be played. Download it to open in another app."),
      ).toBeTruthy();
      expect(s.view.getByRole("link", { name: "Download" }).getAttribute("href")).toBe(
        api.fileDownloadUrl("org", kind),
      );
    } finally {
      s.close();
    }
  },
);
