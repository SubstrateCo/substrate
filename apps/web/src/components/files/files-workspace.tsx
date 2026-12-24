import { entityCapabilities } from "@substrate/contracts/access/capabilities";
import {
  fileNameFormSchema,
  listLibrary,
  type LibraryRecord,
  type ListLibrary,
} from "@substrate/contracts/files/library";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";

import { useEffect, useRef, useState } from "react";

import {
  fileFilterFields,
  fileFilterValue,
  fileIcon,
  fileKindFromFilterValue,
  fileLink,
  fileType,
  fileViews,
} from "./file-presentation";
import { FileVideoLink } from "./file-video-link";
import { FilesGrid } from "./files-grid";
import { FilesMobileHeader, FilesMobileNavigation } from "./files-mobile-header";
import { FilesMobileList } from "./files-mobile-list";
import { StorageUsageIndicator } from "./storage-usage";
import { uploadAttachment } from "@/api/files/attachments";
import { FileDropZone } from "@/components/attachments/file-drop-zone";
import { AppTable, tableLink } from "@/components/data-table/app-table";
import { useCursorPages } from "@/components/data-table/pagination/use-cursor-pages";
import { createAppColumnHelper } from "@/components/data-table/table";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { FormMessage } from "@/components/feedback/dialogs/form-message";
import { NameDialog } from "@/components/feedback/dialogs/name-dialog";
import { FilterBar } from "@/components/filters";
import { SegmentedControl } from "@/components/forms/segmented-control";
import { RowAction } from "@/components/layout/actions/row-actions";
import { PageSection, PageToolbar, PageView } from "@/components/layout/page-layout";
import { BackLink, PageHeader } from "@/components/layout/page-layout/page-header";
import { IntentLink } from "@/components/links/intent-link";
import { Timestamp } from "@/components/time/timestamp";
import { Button } from "@/components/ui/button";
import { Item, ItemContent, ItemDescription, ItemMedia, ItemTitle } from "@/components/ui/item";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useMinWidth } from "@/hooks/media/use-media-query";
import { preferences, usePreference } from "@/lib/device-preferences";
import { formatFileSize } from "@/lib/files/format-size";
import { recordIntent } from "@/lib/navigation/record-links";
import {
  cachedLibraryRecord,
  fileLibraryOptions,
  fileRecordOptions,
  fileStorageOptions,
  useFileLibraryMutations,
} from "@/queries/files/library";
import { useUploadLimit } from "@/queries/files/use-attachment-uploads";
import { Folder, Info, LayoutGrid, List, LockKeyhole, Plus, Upload, X } from "lucide-react";

const layouts = [
  { value: "list", label: "List", icon: List },
  { value: "grid", label: "Thumbnails", icon: LayoutGrid },
] as const;
const empty = {
  title: "A place for your files",
  description: "Upload files or create a folder to get started.",
  icon: Folder,
};

export function FilesWorkspace({
  folderId,
  view,
  query,
  kind,
}: {
  folderId?: string;
  view: ListLibrary["view"];
  query: string;
  kind?: ListLibrary["kind"];
}) {
  const { organizationId } = useWorkspaceScope();
  const desktop = useMinWidth("md");
  const [searchOpen, setSearchOpen] = useState(false);
  const searchToolbar = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (searchOpen) searchToolbar.current?.querySelector("input")?.focus();
  }, [searchOpen]);
  const navigate = useNavigate();
  const pages = useCursorPages<string>(`${folderId ?? "root"}:${view}`);
  const navigateFiles = useNavigate({ from: "/files/" });
  const filter = (next: { search?: string; fileKind?: ListLibrary["kind"] }) => {
    pages.reset();
    void navigateFiles({
      to: "/files",
      search: (previous) => ({ ...previous, ...next }),
      replace: true,
      resetScroll: false,
    });
  };
  const input = listLibrary.parse({
    parentFolderId: query ? undefined : (folderId ?? null),
    view,
    query: query || undefined,
    kind,
    cursor: pages.cursor,
  });
  const queryClient = useQueryClient();
  const list = useQuery({
    ...fileLibraryOptions(organizationId, input),
    placeholderData: keepPreviousData,
  });
  const folder = useQuery({
    ...fileRecordOptions(organizationId, folderId),
    placeholderData: () => cachedLibraryRecord(queryClient, organizationId, folderId),
  });
  const [creating, setCreating] = useState(false);
  const [sizeError, setSizeError] = useState<string | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const mutations = useFileLibraryMutations(organizationId);
  const storage = useQuery(fileStorageOptions(organizationId));
  const limit = useUploadLimit(organizationId);
  const showStorage = !!storage.data || storage.isPending;
  const canEdit =
    !folderId || entityCapabilities({ level: folder.data?.level, archived: false }).canEdit;
  const uploads = useMutation({
    mutationFn: async (files: File[]) => {
      for (const file of files) {
        const fileId = await uploadAttachment(file, new AbortController().signal, () => {});
        await mutations.save.mutateAsync({
          requestId: crypto.randomUUID(),
          file: { type: "uploaded_file", fileId },
          parentFolderId: folderId ?? null,
          overwrite: false,
        });
      }
    },
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: fileStorageOptions(organizationId).queryKey }),
  });
  const upload = (files: File[]) => {
    if (!canEdit || uploads.isPending) return;
    if (files.some((file) => !file.size || file.size > limit.bytes)) {
      setSizeError(`Choose files between 1 byte and ${limit.label} each.`);
      return;
    }
    setSizeError(null);
    uploads.mutate(files);
  };
  const items = (list.data?.items ?? []).toSorted(
    (a, b) =>
      Number(b.entityType === "file_folder") - Number(a.entityType === "file_folder") ||
      a.name.localeCompare(b.name),
  );
  const layout = usePreference(preferences.filesLayout);
  const listState = {
    loading: list.isPending,
    error: list.error,
    onRetry: () => void list.refetch(),
    empty,
  };
  const showDetails = (record: string) =>
    void navigate({ to: ".", search: (previous) => ({ ...previous, record }) });
  const details = (item: LibraryRecord) =>
    !desktop ? (
      <IconAction
        label={`Details for ${item.name}`}
        size="icon-touch"
        onClick={() => showDetails(item.entityId)}
      >
        <Info aria-hidden="true" />
      </IconAction>
    ) : (
      <RowAction label={`Details for ${item.name}`} onClick={() => showDetails(item.entityId)}>
        <Info aria-hidden="true" />
      </RowAction>
    );
  const title = folderId
    ? (folder.data?.name ?? "Folder")
    : (fileViews.find((item) => item.key === view)?.label ?? "All files");
  const searching = searchOpen || !!query || !!kind;
  const closeSearch = () => {
    setSearchOpen(false);
    filter({ search: undefined, fileKind: undefined });
  };
  const createFolder = () => {
    mutations.create.reset();
    setCreating(true);
  };
  const mobileEmpty =
    query || kind
      ? {
          title: "No matching files",
          description: "Try a different search or clear your filters.",
          icon: Folder,
          action: (
            <Button variant="outline" onClick={closeSearch}>
              Clear search and filters
            </Button>
          ),
        }
      : {
          ...empty,
          action: canEdit ? (
            <PendingButton
              size="selection"
              pending={uploads.isPending}
              onClick={() => picker.current?.click()}
            >
              <Upload aria-hidden="true" />
              Upload files
            </PendingButton>
          ) : undefined,
        };
  return (
    <>
      <PageView
        header={
          !desktop ? (
            <FilesMobileHeader
              organizationId={organizationId}
              folder={
                folderId ? { name: title, parentFolderId: folder.data?.parentFolderId } : undefined
              }
              searching={searching}
              onSearch={() => (searching ? closeSearch() : setSearchOpen(true))}
              canEdit={canEdit}
              uploading={uploads.isPending}
              onUpload={() => picker.current?.click()}
              onCreate={createFolder}
              onDetails={() => folderId && showDetails(folderId)}
              layout={layout}
              onLayoutChange={preferences.filesLayout.write}
              storage={storage.data}
            />
          ) : (
            <PageHeader
              leading={
                folderId && (
                  <BackLink>
                    <Link
                      to="/files"
                      search={{
                        workspaceId: organizationId,
                        folderId: folder.data?.parentFolderId ?? undefined,
                      }}
                    >
                      Back to parent folder
                    </Link>
                  </BackLink>
                )
              }
              mobileSearch
              title={title}
              actions={
                <>
                  {showStorage && (
                    <StorageUsageIndicator usage={storage.data} className="max-lg:hidden" />
                  )}
                  {folderId && (
                    <IconAction label="Folder details" onClick={() => showDetails(folderId)}>
                      <Info aria-hidden="true" />
                    </IconAction>
                  )}
                  <Button variant="outline" size="sm" disabled={!canEdit} onClick={createFolder}>
                    <Plus aria-hidden="true" />
                    New folder
                  </Button>
                  <PendingButton
                    size="sm"
                    pending={uploads.isPending}
                    disabled={!canEdit}
                    onClick={() => picker.current?.click()}
                  >
                    <Upload aria-hidden="true" />
                    Upload files
                  </PendingButton>
                </>
              }
            />
          )
        }
        navigation={
          !desktop &&
          !folderId && <FilesMobileNavigation organizationId={organizationId} view={view} />
        }
      >
        <input
          ref={picker}
          type="file"
          multiple
          className="hidden"
          aria-label="Choose files to upload"
          onChange={(event) => {
            upload(Array.from(event.target.files ?? []));
            event.target.value = "";
          }}
        />
        {desktop && showStorage && (
          <StorageUsageIndicator usage={storage.data} amounts className="-ml-1 lg:hidden" />
        )}
        <FormMessage error={sizeError ?? uploads.error} />
        <FileDropZone
          label="Files"
          disabled={!canEdit || uploads.isPending}
          onFiles={upload}
          className="flex min-h-0 flex-1 flex-col"
        >
          <PageSection>
            {(desktop || searching) && (
              <div ref={searchToolbar}>
                <PageToolbar
                  search={{
                    label: "Search files",
                    placeholder: "Search files and folders",
                    value: query,
                    onChange: (value) => filter({ search: value || undefined }),
                  }}
                  filters={
                    <FilterBar
                      fields={fileFilterFields}
                      value={fileFilterValue(kind)}
                      onValueChange={(value) =>
                        filter({ fileKind: fileKindFromFilterValue(value) })
                      }
                    />
                  }
                  actions={
                    desktop ? (
                      <SegmentedControl
                        aria-label="File layout"
                        iconOnly
                        value={layout}
                        options={layouts}
                        onValueChange={preferences.filesLayout.write}
                      />
                    ) : (
                      <IconAction label="Close file search" onClick={closeSearch}>
                        <X aria-hidden="true" />
                      </IconAction>
                    )
                  }
                />
              </div>
            )}
            {layout === "grid" && (
              <FilesGrid
                items={items}
                {...listState}
                empty={desktop ? empty : mobileEmpty}
                pager={pages.pager("Files", list.data?.nextCursor, list.isFetching)}
                organizationId={organizationId}
                actions={details}
              />
            )}
            {layout === "list" && !desktop && (
              <FilesMobileList
                items={items}
                {...listState}
                empty={mobileEmpty}
                pager={pages.pager("Files", list.data?.nextCursor, list.isFetching)}
                organizationId={organizationId}
                actions={details}
              />
            )}
            {layout === "list" && desktop && (
              <AppTable
                name="Files"
                columns={fileColumns(organizationId)}
                data={items}
                getRowId={(item) => item.entityId}
                {...listState}
                pagination={pages.tablePagination(list.data?.nextCursor, { pageSize: 50 })}
                rowActions={{ label: (item) => `Details for ${item.name}`, render: details }}
                renderMobileRow={(item) => {
                  const Icon = fileIcon(item);
                  return (
                    <Item>
                      <FileVideoLink organizationId={organizationId} item={item}>
                        <ItemMedia variant="icon">
                          <Icon aria-hidden="true" />
                        </ItemMedia>
                      </FileVideoLink>
                      <IntentLink
                        {...fileLink(organizationId, item)}
                        intent={recordIntent(organizationId, item)}
                        aria-label={item.name}
                        className="flex min-w-0 flex-1 items-center gap-2"
                      >
                        <ItemContent>
                          <ItemTitle>{item.name}</ItemTitle>
                          <ItemDescription>
                            {item.entityType === "file_folder"
                              ? "Folder"
                              : formatFileSize(item.size)}{" "}
                            · <Timestamp value={item.updatedAt} />
                          </ItemDescription>
                        </ItemContent>
                        <LockKeyhole aria-hidden="true" className="size-4 text-muted-foreground" />
                      </IntentLink>
                    </Item>
                  );
                }}
              />
            )}
          </PageSection>
        </FileDropZone>
      </PageView>
      {creating && (
        <NameDialog
          title="New folder"
          saveLabel="Create folder"
          field={{ id: "file-name", label: "Name", maxLength: 255, autoFocus: true }}
          schema={fileNameFormSchema}
          requireName
          pending={mutations.create.isPending}
          error={mutations.create.error}
          onClose={() => setCreating(false)}
          onSave={async (name) => {
            const created = await mutations.create.mutateAsync({
              requestId: crypto.randomUUID(),
              name,
              parentFolderId: folderId ?? null,
            });
            setCreating(false);
            pages.reset();
            await navigate({
              to: "/files",
              search: { workspaceId: organizationId, folderId: created.entityId },
            });
          }}
        />
      )}
    </>
  );
}

const column = createAppColumnHelper<LibraryRecord>();
function fileColumns(organizationId: string) {
  return column.columns([
    column.accessor("name", {
      header: "Name",
      meta: { width: "fill" },
      cell: ({ row }) => {
        const Icon = fileIcon(row.original);
        return (
          <div className="flex items-center gap-3">
            <FileVideoLink organizationId={organizationId} item={row.original}>
              <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-inset text-muted-foreground">
                <Icon aria-hidden="true" className="size-4" />
              </span>
            </FileVideoLink>
            <IntentLink
              {...fileLink(organizationId, row.original)}
              intent={recordIntent(organizationId, row.original)}
              className={`${tableLink} flex-1`}
            >
              {row.original.name}
            </IntentLink>
          </div>
        );
      },
    }),
    column.accessor("entityType", {
      header: "Type",
      meta: { width: "w-28", hideBelow: "@3xl" },
      cell: ({ row }) => fileType(row.original),
    }),
    column.accessor("updatedAt", {
      header: "Modified",
      meta: { width: "w-36" },
      cell: ({ row }) => <Timestamp value={row.original.updatedAt} />,
    }),
    column.accessor("size", {
      header: "Size",
      meta: { width: "w-20", align: "end", hideBelow: "@3xl" },
      cell: ({ row }) => formatFileSize(row.original.size),
    }),
  ]);
}
