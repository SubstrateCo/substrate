import "@/components/test-support";
import type { LibraryRecord } from "@substrate/contracts/files/library";

import {
  fileDragType,
  fileLink,
  useFileInteraction,
  type FilesViewProps,
} from "./file-presentation";
import { Button } from "@/components/ui/button";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, expect, mock, test, vi } from "bun:test";

const source: LibraryRecord = {
  entityId: "source",
  entityType: "file",
  name: "Notes.txt",
  parentFolderId: null,
  accessEntityId: "source",
  level: "owner",
  archived: false,
  contentType: "text/plain",
  size: 20,
  file: { type: "file_record", recordId: "source" },
  createdAt: "2026-12-10T09:00:00.000Z",
  updatedAt: "2026-12-10T09:00:00.000Z",
};
const folder: LibraryRecord = {
  ...source,
  entityId: "folder",
  entityType: "file_folder",
  name: "Documents",
  contentType: null,
  file: null,
  size: null,
};

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function Harness({
  item,
  props,
  onOpen,
}: {
  item: LibraryRecord;
  props: FilesViewProps;
  onOpen: () => void;
}) {
  const interaction = useFileInteraction(item, props);
  return (
    <div {...interaction.handlers} data-testid="row">
      <Button onClick={onOpen}>Open file</Button>
      <Button data-file-control onClick={onOpen}>
        File action
      </Button>
    </div>
  );
}

function setup(item = source) {
  const onSelect = mock();
  const onDropItem = mock();
  const onOpen = mock();
  const props: FilesViewProps = {
    organizationId: "org",
    items: [source, folder],
    loading: false,
    error: null,
    onRetry: () => {},
    empty: { title: "No files" },
    actions: () => null,
    view: "mine",
    searching: false,
    selected: new Set(),
    onSelect,
    onDropItem,
  };
  const view = render(<Harness item={item} props={props} onOpen={onOpen} />);
  return { ...view, props, onSelect, onDropItem, onOpen };
}

test("file selection modifiers stop opening and preserve shift range intent", () => {
  const view = setup();
  const open = view.getByRole("button", { name: "Open file" });
  fireEvent.click(open, { ctrlKey: true });
  fireEvent.click(open, { metaKey: true });
  fireEvent.click(open, { shiftKey: true });
  expect(view.onSelect.mock.calls).toEqual([
    [source, false],
    [source, false],
    [source, true],
  ]);
  expect(view.onOpen).not.toHaveBeenCalled();
  fireEvent.click(open);
  expect(view.onOpen).toHaveBeenCalledTimes(1);
});

test("selection mode toggles records but keeps independent file actions usable", () => {
  const view = setup();
  view.rerender(
    <Harness
      item={source}
      props={{ ...view.props, selected: new Set(["folder"]) }}
      onOpen={view.onOpen}
    />,
  );
  fireEvent.click(view.getByRole("button", { name: "Open file" }));
  expect(view.onSelect).toHaveBeenCalledWith(source, false);
  expect(view.onOpen).not.toHaveBeenCalled();
  fireEvent.click(view.getByRole("button", { name: "File action" }));
  expect(view.onOpen).toHaveBeenCalledTimes(1);
  expect(view.onSelect).toHaveBeenCalledTimes(1);
});

test("touch long press selects once and suppresses the following open", async () => {
  vi.useFakeTimers();
  const view = setup();
  const open = view.getByRole("button", { name: "Open file" });
  fireEvent.pointerDown(open, { pointerType: "touch", clientX: 10, clientY: 10 });
  await act(async () => {
    vi.advanceTimersByTime(500);
  });
  fireEvent.pointerUp(open, { pointerType: "touch" });
  fireEvent.click(open);
  expect(view.onSelect.mock.calls).toEqual([[source, false]]);
  expect(view.onOpen).not.toHaveBeenCalled();
});

test("scrolling cancels long press instead of selecting a file", async () => {
  vi.useFakeTimers();
  const view = setup();
  const open = view.getByRole("button", { name: "Open file" });
  fireEvent.pointerDown(open, { pointerType: "touch", clientX: 10, clientY: 10 });
  fireEvent.pointerMove(open, { pointerType: "touch", clientX: 10, clientY: 30 });
  await act(async () => {
    vi.advanceTimersByTime(500);
  });
  expect(view.onSelect.mock.calls).toEqual([]);
});

test("internal drops move a known record into a folder and reject invalid sources", () => {
  const view = setup(folder);
  const row = view.getByTestId("row");
  const drop = (id: string) =>
    fireEvent.drop(row, {
      dataTransfer: { types: [fileDragType], getData: () => id },
    });
  drop("unknown");
  drop("folder");
  expect(view.onDropItem).not.toHaveBeenCalled();
  drop("source");
  expect(view.onDropItem).toHaveBeenCalledWith(source, folder);
  expect(view.onDropItem).toHaveBeenCalledTimes(1);
});

test("folder links keep the current library view", () => {
  expect(fileLink("org", folder, "shared").search).toHaveProperty("view", "shared");
});
