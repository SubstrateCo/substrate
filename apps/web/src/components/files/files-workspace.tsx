import { atLeast } from "@substrate/contracts/access/levels";
import {
  listLibrary,
  type LibraryRecord,
  type ListLibrary,
} from "@substrate/contracts/files/library";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";

import { useRef, useState } from "react";

import { FileNameDialog } from "./file-detail";
import { fileFilterFields, fileFilterValue, fileKindFromFilterValue } from "./file-filters";
import { fileIcon, fileLink, fileSize, fileType } from "./file-presentation";
import { FileVideoLink } from "./file-video-link";
import { FilesGrid } from "./files-grid";
import { StorageUsageIndicator } from "./storage-usage";
import { uploadAttachment } from "@/api/files/attachments";
import { FileDropZone } from "@/components/attachments/file-drop-zone";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { FormMessage } from "@/components/feedback/dialogs/form-message";
import { FilterBar } from "@/components/filters";
import { SegmentedControl } from "@/components/forms/segmented-control";
import { RowAction } from "@/components/layout/actions/row-actions";
import { IntentLink } from "@/components/layout/intent-link";
import { PageHeader, BackLink } from "@/components/layout/page-header";
import {
  CollectionToolbar,
  PageLayout,
  PageContent,
  PageSection,
  PageSidebar,
  PageSidebarHeader,
  PageSidebarContent,
  SidebarNav,
} from "@/components/layout/page-layout";
import { AppTable, tableLink } from "@/components/table/app-table";
import { useCursorPages } from "@/components/table/pagination/use-cursor-pages";
import { createAppColumnHelper } from "@/components/table/table";
import { Timestamp } from "@/components/time/timestamp";
import { Button } from "@/components/ui/button";
import { Item, ItemContent, ItemDescription, ItemMedia, ItemTitle } from "@/components/ui/item";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { preferences, usePreference } from "@/lib/device-preferences";
import { recordIntent } from "@/lib/navigation/record-links";
import {
  fileLibraryOptions,
  fileRecordOptions,
  fileStorageOptions,
  useFileLibraryMutations,
} from "@/queries/files/library";
import { useUploadLimit } from "@/queries/files/use-attachment-uploads";
import {
  Files,
  Folder,
  Info,
  LayoutGrid,
  List,
  LockKeyhole,
  Plus,
  Upload,
  Users,
  UserRound,
} from "lucide-react";

const views = [
  { key: "all", label: "All files", icon: Files, search: {} },
  { key: "mine", label: "My files", icon: UserRound, search: { view: "mine" } },
  { key: "shared", label: "Shared with me", icon: Users, search: { view: "shared" } },
] as const;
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
  const navigate = useNavigate();
  const pages = useCursorPages<string>();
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
  const list = useQuery(fileLibraryOptions(organizationId, input));
  const folder = useQuery(fileRecordOptions(organizationId, folderId));
  const [creating, setCreating] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const mutations = useFileLibraryMutations(organizationId);
  const storage = useQuery(fileStorageOptions(organizationId));
  const limit = useUploadLimit(organizationId);
  // Hidden quietly when the usage cannot be read; it holds its space while it loads.
  const showStorage = !!storage.data || storage.isPending;
  const queryClient = useQueryClient();
  const canEdit = !folderId || atLeast(folder.data?.level, "edit");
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
    // Some files may have been stored before one failed.
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: fileStorageOptions(organizationId).queryKey }),
  });
  const uploading = uploads.isPending;
  const [sizeError, setSizeError] = useState<string | null>(null);
  const upload = (files: File[]) => {
    if (!canEdit || uploading) return;
    if (files.some((file) => !file.size || file.size > limit.bytes)) {
      setSizeError(`Choose files between 1 byte and ${limit.label} each.`);
      return;
    }
    setSizeError(null);
    uploads.mutate(files);
  };
  const items = [...(list.data?.items ?? [])].sort(
    (a, b) =>
      Number(b.entityType === "file_folder") - Number(a.entityType === "file_folder") ||
      a.name.localeCompare(b.name),
  );
  const layout = usePreference(preferences.filesLayout);
  const hasNextPage = !!list.data?.nextCursor;
  const turnPage = (index: number) => {
    if (index < pages.pageIndex) pages.previous();
    else if (list.data?.nextCursor) pages.next(list.data.nextCursor);
  };
  const listState = {
    loading: list.isPending,
    error: list.error,
    onRetry: () => void list.refetch(),
    empty,
  };
  const showDetails = (record: string) =>
    void navigate({ to: ".", search: (previous) => ({ ...previous, record }) });
  const details = (item: LibraryRecord) => (
    <RowAction label={`Details for ${item.name}`} onClick={() => showDetails(item.entityId)}>
      <Info aria-hidden="true" />
    </RowAction>
  );
  let title: string = views.find((item) => item.key === view)?.label ?? "All files";
  if (folderId) title = folder.data?.name ?? "Folder";
  return (
    <PageLayout id="files" aria-label="Files application">
      <PageSidebar aria-label="Files">
        <PageSidebarHeader title="Files" className="max-md:hidden" />
        <PageSidebarContent>
          <SidebarNav
            label="File views"
            items={views.map(({ key, label, icon, search }) => ({
              key,
              label,
              icon,
              current: view === key,
              link: { to: "/files", search: { workspaceId: organizationId, ...search } },
            }))}
          />
        </PageSidebarContent>
      </PageSidebar>
      <PageContent variant="page">
        {folderId && (
          <div>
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
          </div>
        )}
        <PageHeader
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
              <Button
                variant="outline"
                size="sm"
                disabled={!canEdit}
                onClick={() => {
                  mutations.create.reset();
                  setCreating(true);
                }}
              >
                <Plus aria-hidden="true" />
                New folder
              </Button>
              <PendingButton
                size="sm"
                pending={uploading}
                disabled={!canEdit}
                onClick={() => picker.current?.click()}
              >
                <Upload aria-hidden="true" />
                Upload files
              </PendingButton>
            </>
          }
        />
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
        {/* Below `lg` the chip would push the header actions under the title, and phones have no
            hover: the usage gets its own line with the amounts, instead of crowding the actions. */}
        {showStorage && (
          <StorageUsageIndicator usage={storage.data} amounts className="-ml-1 lg:hidden" />
        )}
        <FormMessage error={sizeError ?? uploads.error} />
        <FileDropZone
          label="Files"
          disabled={!canEdit || uploading}
          onFiles={upload}
          className="flex min-h-0 flex-1 flex-col"
        >
          <PageSection>
            <CollectionToolbar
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
                  onValueChange={(value) => filter({ fileKind: fileKindFromFilterValue(value) })}
                />
              }
              actions={
                <SegmentedControl
                  aria-label="File layout"
                  iconOnly
                  value={layout}
                  options={layouts}
                  onValueChange={preferences.filesLayout.write}
                />
              }
            />
            {layout === "grid" ? (
              <FilesGrid
                items={items}
                {...listState}
                pager={
                  pages.pageIndex > 0 || hasNextPage
                    ? {
                        name: "Files",
                        pageIndex: pages.pageIndex,
                        pageCount: -1,
                        canPrevious: pages.pageIndex > 0,
                        canNext: hasNextPage,
                        onPageChange: turnPage,
                        disabled: list.isFetching,
                      }
                    : undefined
                }
                organizationId={organizationId}
                actions={details}
              />
            ) : (
              <AppTable
                name="Files"
                columns={fileColumns(organizationId)}
                data={items}
                getRowId={(item) => item.entityId}
                {...listState}
                pagination={{
                  mode: "server",
                  pageIndex: pages.pageIndex,
                  pageSize: 50,
                  hasNextPage,
                  onPageChange: turnPage,
                }}
                rowActions={{
                  label: (item) => `Details for ${item.name}`,
                  render: details,
                }}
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
                            {item.entityType === "file_folder" ? "Folder" : fileSize(item.size)} ·{" "}
                            <Timestamp value={item.updatedAt} />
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
        {creating && (
          <FileNameDialog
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
      </PageContent>
    </PageLayout>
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
      cell: ({ row }) => fileSize(row.original.size),
    }),
  ]);
}
