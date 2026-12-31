import type { LibraryRecord } from "@substrate/contracts/files/library";

import { createContext, createElement, useContext, type ReactNode } from "react";

import {
  fileFolderLink,
  fileIcon,
  fileLink,
  fileType,
  fileViews,
  useFileInteraction,
  type FilesViewProps,
} from "./file-presentation";
import { FileVideoLink } from "./file-video-link";
import { AppTable } from "@/components/data-table/app-table";
import { Pager } from "@/components/data-table/pagination/table-pagination";
import { createAppColumnHelper } from "@/components/data-table/table";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ErrorState } from "@/components/feedback/states/error-state";
import { LoadingState } from "@/components/feedback/states/loading-state";
import { LabelBadge } from "@/components/labels/label-badge";
import { IntentLink } from "@/components/links/intent-link";
import { Timestamp } from "@/components/time/timestamp";
import { Checkbox } from "@/components/ui/checkbox";
import { Item, ItemActions, ItemContent, ItemMedia } from "@/components/ui/item";
import { formatFileSize } from "@/lib/files/format-size";
import { recordIntent } from "@/lib/navigation/record-links";
import { cn } from "cn";
import { ChevronRight, Folder } from "lucide-react";

export function FileResultsState({
  items,
  loading,
  error,
  onRetry,
  empty,
  children,
}: FilesViewProps & { children: ReactNode }) {
  if (loading && !items.length && !error) return <LoadingState label="Loading files" />;
  if (!items.length)
    return error ? (
      <ErrorState title="Couldn’t load files" onRetry={onRetry} />
    ) : (
      <ContentNotice {...empty} />
    );
  return (
    <>
      {loading && (
        <span role="status" className="sr-only">
          Loading files
        </span>
      )}
      {error && <ErrorState variant="compact" title="Couldn’t load files" onRetry={onRetry} />}
      {children}
    </>
  );
}

const glyphSizes = { row: "size-8", large: "size-12", compact: "size-6" } as const;

export function FileGlyph({
  item,
  size = "row",
}: {
  item: LibraryRecord;
  size?: keyof typeof glyphSizes;
}) {
  return createElement(fileIcon(item), {
    "aria-hidden": true,
    className: cn(
      "shrink-0",
      glyphSizes[size],
      item.entityType === "file_folder"
        ? "fill-primary/80 stroke-primary text-primary"
        : "text-muted-foreground",
    ),
    strokeWidth: item.entityType === "file_folder" ? 1.25 : 1.5,
  });
}

export function FileSelection({
  item,
  props,
  compact = false,
}: {
  item: LibraryRecord;
  props: FilesViewProps;
  compact?: boolean;
}) {
  return (
    <span
      data-file-control
      className={cn(
        "relative z-10 flex shrink-0 items-center justify-center",
        compact ? "size-6" : "size-8",
        !props.selected.size &&
          "opacity-0 group-focus-within/row:opacity-100 group-hover/row:opacity-100 [@media(hover:none)]:hidden",
      )}
    >
      <Checkbox
        aria-label={`Select ${item.name}`}
        checked={props.selected.has(item.entityId)}
        onClick={(event) => {
          event.stopPropagation();
          props.onSelect(item, event.shiftKey);
        }}
      />
    </span>
  );
}

export function FileLocation({ item, props }: { item: LibraryRecord; props: FilesViewProps }) {
  if (!props.searching || !item.path) return null;
  const nested = item.path.length > 0;
  return (
    <div
      data-file-control
      aria-label={`Location of ${item.name}`}
      className="relative z-10 flex min-w-0 items-center gap-0.5 overflow-hidden text-xs text-muted-foreground"
    >
      <IntentLink
        to="/files"
        search={{ workspaceId: props.organizationId, view: props.view }}
        className={cn(
          "shrink-0 underline-offset-4 hover:text-foreground hover:underline",
          nested && "max-md:hidden",
        )}
      >
        {fileViews.find((view) => view.key === props.view)?.label}
      </IntentLink>
      {item.path.map((folder) => (
        <span
          key={folder.entityId}
          className="flex min-w-0 items-center gap-0.5 max-md:not-last:hidden"
        >
          <Folder aria-hidden="true" className="mr-1 size-3 shrink-0 md:hidden" />
          <ChevronRight aria-hidden="true" className="size-3 shrink-0 max-md:hidden" />
          <IntentLink
            {...fileFolderLink(props.organizationId, folder.entityId, props.view)}
            className="truncate underline-offset-4 hover:text-foreground hover:underline"
            title={folder.name}
          >
            {folder.name}
          </IntentLink>
        </span>
      ))}
    </div>
  );
}

export function FileName({ item, props }: { item: LibraryRecord; props: FilesViewProps }) {
  return (
    <IntentLink
      {...fileLink(props.organizationId, item, props.view)}
      intent={recordIntent(props.organizationId, item)}
      draggable={false}
      data-file-name
      onKeyDown={(event) => {
        if (event.altKey || event.metaKey || event.ctrlKey) return;
        if (event.key === " ") {
          event.preventDefault();
          props.onSelect(item, event.shiftKey);
          return;
        }
        if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
        const names = event.currentTarget
          .closest('[role="region"]')
          ?.querySelectorAll<HTMLElement>("[data-file-name]");
        if (!names) return;
        const index = [...names].indexOf(event.currentTarget);
        event.preventDefault();
        names[index + (event.key === "ArrowDown" ? 1 : -1)]?.focus();
      }}
      title={item.name}
      className="line-clamp-2 min-w-0 rounded-sm text-sm leading-snug font-medium wrap-anywhere underline-offset-4 outline-none after:absolute after:inset-0 after:rounded-md hover:underline focus-visible:ring-2 focus-visible:ring-ring"
    >
      {item.name}
    </IntentLink>
  );
}

function FileLabels({ item }: { item: LibraryRecord }) {
  const labels = item.labels;
  if (!labels?.length) return null;
  return (
    <span className="flex min-w-0 items-center gap-1 overflow-hidden">
      {labels.slice(0, 2).map((label) => (
        <LabelBadge key={label.id} label={label} />
      ))}
      {labels.length > 2 && (
        <span className="text-xs text-muted-foreground">+{labels.length - 2}</span>
      )}
    </span>
  );
}

export function FileItem({
  item,
  props,
  compact = false,
}: {
  item: LibraryRecord;
  props: FilesViewProps;
  compact?: boolean;
}) {
  return (
    <Item size={compact ? "xs" : "default"} wrap="never" mediaAlignment="center">
      <FileSelection item={item} props={props} />
      <ItemMedia>
        <FileVideoLink organizationId={props.organizationId} item={item}>
          <FileGlyph item={item} />
        </FileVideoLink>
      </ItemMedia>
      <ItemContent>
        <FileName item={item} props={props} />
        <FileLabels item={item} />
        {!compact && (
          <p className="text-xs text-muted-foreground">
            {item.entityType === "file_folder" ? "Folder" : formatFileSize(item.size)}
            {" · "}
            <Timestamp value={item.updatedAt} />
          </p>
        )}
        <FileLocation item={item} props={props} />
      </ItemContent>
      <ItemActions data-file-control>
        <div className="relative z-10">{props.actions(item)}</div>
      </ItemActions>
    </Item>
  );
}

const FilesListContext = createContext<FilesViewProps | null>(null);

function useFilesList() {
  const props = useContext(FilesListContext);
  if (!props) throw new Error("File rows require FilesList");
  return props;
}

function DesktopFileName({ item }: { item: LibraryRecord }) {
  const props = useFilesList();
  const interaction = useFileInteraction(item, props);
  return props.actions(
    item,
    <div
      {...interaction.handlers}
      className={cn(
        "group/row relative flex min-w-0 items-center gap-2 rounded-md pr-2",
        props.selected.has(item.entityId) && "bg-row-selected text-row-selected-foreground",
        interaction.over && "bg-row-highlight ring-2 ring-ring",
      )}
    >
      <FileSelection item={item} props={props} compact />
      <FileVideoLink organizationId={props.organizationId} item={item} compact>
        <FileGlyph item={item} size="compact" />
      </FileVideoLink>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <FileName item={item} props={props} />
        <FileLabels item={item} />
        <FileLocation item={item} props={props} />
      </div>
    </div>,
  );
}

const column = createAppColumnHelper<LibraryRecord>();

function FileActions({ item }: { item: LibraryRecord }) {
  const props = useFilesList();
  return <div data-file-control>{props.actions(item)}</div>;
}

const columns = column.columns([
  column.accessor("name", {
    header: "Name",
    enableSorting: false,
    meta: { width: "fill" },
    cell: ({ row }) => <DesktopFileName item={row.original} />,
  }),
  column.accessor("entityType", {
    header: "Type",
    enableSorting: false,
    meta: { width: "w-28", hideBelow: "@3xl" },
    cell: ({ row }) => <span className="text-muted-foreground">{fileType(row.original)}</span>,
  }),
  column.accessor("updatedAt", {
    header: "Modified",
    enableSorting: false,
    meta: { width: "w-36" },
    cell: ({ row }) => <Timestamp value={row.original.updatedAt} />,
  }),
  column.accessor("size", {
    header: "Size",
    enableSorting: false,
    meta: { width: "w-20", align: "end", hideBelow: "@3xl" },
    cell: ({ row }) => (
      <span className="text-muted-foreground tabular-nums">
        {row.original.entityType === "file_folder" ? "—" : formatFileSize(row.original.size)}
      </span>
    ),
  }),
  column.display({
    id: "actions",
    header: "",
    meta: { width: "w-20", controls: true, align: "end" },
    cell: ({ row }) => <FileActions item={row.original} />,
  }),
]);

export function FilesList(props: FilesViewProps) {
  return (
    <FilesListContext value={props}>
      <div className="flex min-w-0 flex-1 flex-col gap-3">
        <FileResultsState {...props}>
          <AppTable
            name="Files"
            columns={columns}
            data={props.items}
            getRowId={(item) => item.entityId}
            loading={props.loading}
            fetching={props.fetching}
            empty={{ title: props.empty.title, icon: Folder }}
            pagination={
              props.tablePagination ?? { mode: "client", pageSize: Math.max(1, props.items.length) }
            }
          />
        </FileResultsState>
        {(!props.tablePagination || !props.items.length) && props.pager && (
          <Pager {...props.pager} />
        )}
      </div>
    </FilesListContext>
  );
}
