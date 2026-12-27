import type { LibraryRecord } from "@substrate/contracts/files/library";

import type { ReactNode } from "react";

import { appProviders } from "@/components/test-support";
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, mock, test } from "bun:test";

const reads: string[] = [];
const denied = new Set<string>();
const ids = Array.from(
  { length: 8 },
  (_, index) => `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
);
const scope = { userId: "shortcut-viewer", organizationId: "shortcut-org" };
const api = { ...(await import("@/api/files/library")) };
function record(entityId: string): LibraryRecord {
  return {
    entityId,
    entityType: "file",
    name: `File ${entityId}`,
    parentFolderId: null,
    accessEntityId: entityId,
    level: "view",
    archived: false,
    contentType: "text/plain",
    size: 10,
    file: { type: "file_record", recordId: entityId },
    createdAt: "2026-12-10T09:00:00.000Z",
    updatedAt: "2026-12-10T09:00:00.000Z",
  };
}
await mock.module("@/api/files/library", () => ({
  ...api,
  getFileRecord: async (_organizationId: string, id: string) => {
    reads.push(id);
    if (denied.has(id)) throw new Error("Not accessible");
    return record(id);
  },
}));
const router = { ...(await import("@tanstack/react-router")) };
await mock.module("@tanstack/react-router", () => ({
  ...router,
  Link: ({ children, onClick }: { children: ReactNode; onClick?: () => void }) => (
    <a href="#file" onClick={onClick}>
      {children}
    </a>
  ),
}));
const { FileShortcuts, useRecentFile } = await import("./file-shortcuts");
const { preferences } = await import("@/lib/device-preferences");
const { fileRecordOptions } = await import("@/queries/files/library");

afterEach(() => {
  cleanup();
  reads.length = 0;
  denied.clear();
  preferences.recentFiles(scope).write([]);
  preferences.starredFiles(scope).write([]);
  preferences.fileShortcutSections(scope).write({});
});

describe("file shortcuts", () => {
  for (const section of ["Recent", "Starred"] as const) {
    test(`${section} pages reach all saved IDs with at most five reads per page and recheck on return`, async () => {
      const preference = section === "Recent" ? preferences.recentFiles : preferences.starredFiles;
      preference(scope).write(ids);
      const { Providers } = await appProviders({ scope });
      const view = render(
        <Providers>
          <FileShortcuts />
        </Providers>,
      );
      const disclosure = view.getByRole("button", { name: section });
      expect(disclosure.getAttribute("aria-expanded")).toBe("false");
      fireEvent.click(disclosure);
      expect(disclosure.getAttribute("aria-expanded")).toBe("true");
      await waitFor(() => expect(view.getAllByRole("link")).toHaveLength(5));
      expect(reads).toEqual(ids.slice(0, 5));
      const previous = () =>
        view.getByRole("button", { name: `Previous ${section.toLowerCase()} files` });
      const next = () => view.getByRole("button", { name: `Next ${section.toLowerCase()} files` });
      expect(previous().hasAttribute("disabled")).toBe(true);
      fireEvent.click(next());
      await waitFor(() => expect(view.getAllByRole("link")).toHaveLength(3));
      expect(reads.slice(5)).toEqual(ids.slice(5));
      for (const id of ids.slice(5)) expect(view.getByText(`File ${id}`)).toBeTruthy();
      expect(next().hasAttribute("disabled")).toBe(true);
      denied.add(ids[0]!);
      fireEvent.click(previous());
      expect(view.queryByText(`File ${ids[0]}`)).toBeNull();
      await waitFor(() => expect(view.getAllByRole("link")).toHaveLength(4));
      expect(reads.slice(8)).toEqual(ids.slice(0, 5));
      expect(view.queryByText(`File ${ids[0]}`)).toBeNull();
      fireEvent.click(disclosure);
      expect(disclosure.getAttribute("aria-expanded")).toBe("false");
      act(() => preference(scope).write(ids.toReversed()));
      expect(reads).toHaveLength(13);
    });
  }

  test("removing the last page returns to the remaining IDs without an empty dead end", async () => {
    preferences.starredFiles(scope).write(ids);
    const { Providers } = await appProviders({ scope });
    const view = render(
      <Providers>
        <FileShortcuts />
      </Providers>,
    );
    fireEvent.click(view.getByRole("button", { name: "Starred" }));
    await waitFor(() => expect(view.getAllByRole("link")).toHaveLength(5));
    fireEvent.click(view.getByRole("button", { name: "Next starred files" }));
    await waitFor(() => expect(view.getAllByRole("link")).toHaveLength(3));
    act(() => preferences.starredFiles(scope).write(ids.slice(0, 2)));
    await waitFor(() => expect(view.getAllByRole("link")).toHaveLength(2));
    expect(view.queryByRole("group", { name: "Starred file pages" })).toBeNull();
    expect(reads.slice(8)).toEqual(ids.slice(0, 2));
  });

  test("collapsed lists read nothing; expansion resolves only five latest and closes navigation", async () => {
    preferences.recentFiles(scope).write(ids);
    const { Providers } = await appProviders({ scope });
    let navigated = false;
    const view = render(
      <Providers>
        <FileShortcuts
          onNavigate={() => {
            navigated = true;
          }}
        />
      </Providers>,
    );
    expect(reads).toEqual([]);
    fireEvent.click(view.getByRole("button", { name: "Recent" }));
    await waitFor(() => expect(view.getAllByRole("link")).toHaveLength(5));
    expect(reads).toEqual(ids.slice(0, 5));
    fireEvent.click(view.getAllByRole("link")[0]!);
    expect(navigated).toBe(true);
    fireEvent.click(view.getByRole("button", { name: "Recent" }));
    act(() => preferences.recentFiles(scope).write(ids.toReversed()));
    expect(reads).toEqual(ids.slice(0, 5));
  });

  test("reopening rechecks access and never reveals revoked cached names or backfills", async () => {
    preferences.starredFiles(scope).write(ids);
    const { Providers, client } = await appProviders({ scope });
    client.setQueryData(fileRecordOptions(scope.organizationId, ids[0]).queryKey, record(ids[0]!));
    denied.add(ids[0]!);
    const view = render(
      <Providers>
        <FileShortcuts />
      </Providers>,
    );
    fireEvent.click(view.getByRole("button", { name: "Starred" }));
    expect(view.queryByText(`File ${ids[0]}`)).toBeNull();
    await waitFor(() => expect(view.getAllByRole("link")).toHaveLength(4));
    expect(view.queryByText(`File ${ids[0]}`)).toBeNull();
    expect(reads).toEqual(ids.slice(0, 5));
    fireEvent.click(view.getByRole("button", { name: "Starred" }));
    denied.add(ids[1]!);
    fireEvent.click(view.getByRole("button", { name: "Starred" }));
    expect(view.queryByText(`File ${ids[1]}`)).toBeNull();
    await waitFor(() => expect(view.getAllByRole("link")).toHaveLength(3));
    expect(reads).toHaveLength(10);
  });

  test("visit hook records only IDs and changes its storage scope with the workspace", async () => {
    function Visit({ id }: { id?: string }) {
      useRecentFile(id);
      return null;
    }
    const { Providers } = await appProviders({ scope });
    const view = render(
      <Providers>
        <Visit id={ids[0]} />
      </Providers>,
    );
    view.rerender(
      <Providers>
        <Visit />
      </Providers>,
    );
    view.rerender(
      <Providers>
        <Visit id={ids[1]} />
      </Providers>,
    );
    expect(preferences.recentFiles(scope).read()).toEqual([ids[1]!, ids[0]!]);
    const other = { ...scope, organizationId: "other-org" };
    const OtherProviders = await appProviders({ scope: other });
    view.rerender(
      <OtherProviders>
        <Visit id={ids[2]} />
      </OtherProviders>,
    );
    expect(preferences.recentFiles(other).read()).toEqual([ids[2]!]);
    expect(preferences.recentFiles(scope).read()).toEqual([ids[1]!, ids[0]!]);
    preferences.recentFiles(other).write([]);
  });
});
