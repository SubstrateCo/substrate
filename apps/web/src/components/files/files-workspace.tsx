import { recordCapabilities } from "@substrate/contracts/access/capabilities";
import {
  fileNameFormSchema,
  listLibrary,
  type LibraryRecord,
  type ListLibrary,
} from "@substrate/contracts/files/library";

import {
  hashKey,
  partialMatchKey,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";

import { useEffect, useRef, useState, type ReactElement } from "react";

import { FileActions } from "./file-actions";
import { FileMoveDialog } from "./file-move-dialog";
import { canMoveFile, canMoveFilesTo } from "./file-move-rules";
import {
  fileFilterFields,
  fileFilterValue,
  fileKindFromFilterValue,
  fileViews,
} from "./file-presentation";
import { selectFile, type FileSelection } from "./file-selection";
import { useRecentFile } from "./file-shortcuts";
import { FilesBreadcrumbs } from "./files-breadcrumbs";
import { FilesGrid } from "./files-grid";
import { FilesList } from "./files-list";
import { FilesMobileHeader, FilesMobileNavigation } from "./files-mobile-header";
import { FilesMobileList } from "./files-mobile-list";
import { uploadAttachment } from "@/api/files/attachments";
import { FileDropZone } from "@/components/attachments/file-drop-zone";
import { useCursorPages } from "@/components/data-table/pagination/use-cursor-pages";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { FormMessage } from "@/components/feedback/dialogs/form-message";
import { NameDialog } from "@/components/feedback/dialogs/name-dialog";
import { FilterBar } from "@/components/filters";
import { SegmentedControl } from "@/components/forms/segmented-control";
import { PageSection, PageToolbar, PageView } from "@/components/layout/page-layout";
import { PageHeader } from "@/components/layout/page-layout/page-header";
import { Button } from "@/components/ui/button";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useCoarsePointer, useMinWidth } from "@/hooks/media/use-media-query";
import { preferences, usePreference } from "@/lib/device-preferences";
import {
  cachedLibraryRecord,
  fileLibraryOptions,
  fileRecordOptions,
  fileStorageOptions,
  useFileLibraryMutations,
} from "@/queries/files/library";
import { useUploadLimit } from "@/queries/files/use-attachment-uploads";
import { queryKeys } from "@/queries/keys";
import {
  Folder,
  FolderInput,
  FolderPlus,
  Info,
  LayoutGrid,
  List,
  Search,
  Upload,
  X,
} from "lucide-react";

const layouts = [
  { value: "list", label: "List", icon: List },
  { value: "grid", label: "Thumbnails", icon: LayoutGrid },
] as const;

type Filters = { search?: string; fileKind?: ListLibrary["kind"]; fileScope?: "all" };

export function FilesWorkspace({
  folderId,
  view,
  query,
  kind,
  allFolders = false,
}: {
  folderId?: string;
  view: ListLibrary["view"];
  query: string;
  kind?: ListLibrary["kind"];
  allFolders?: boolean;
}) {
  const { organizationId } = useWorkspaceScope();
  const desktop = useMinWidth("md");
  const [searchOpen, setSearchOpen] = useState(false);
  const searchToolbar = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (searchOpen) searchToolbar.current?.querySelector("input")?.focus();
  }, [searchOpen]);
  const navigate = useNavigate({ from: "/files/" });
  const text = query.trim();
  const searching = !!text;
  const globalSearch = searching && (allFolders || !folderId);
  const scope = hashKey([organizationId, folderId, view, text, kind, allFolders]);
  const pages = useCursorPages<string>(scope);
  const filter = (next: Filters) => {
    void navigate({
      to: "/files",
      search: (previous) => ({ ...previous, ...next }),
      replace: true,
      resetScroll: false,
    });
  };
  const input = listLibrary.parse({
    parentFolderId: globalSearch ? undefined : (folderId ?? null),
    view,
    query: text || undefined,
    kind,
    cursor: pages.cursor,
  });
  const queryClient = useQueryClient();
  const list = useQuery({
    ...fileLibraryOptions(organizationId, input),
    placeholderData: (previous, previousQuery) => {
      if (!previousQuery) return;
      const { cursor: _, ...filters } = input;
      if (
        partialMatchKey(previousQuery.queryKey, queryKeys.fileLibraryList(organizationId, filters))
      )
        return previous;
    },
  });
  const folder = useQuery({
    ...fileRecordOptions(organizationId, folderId),
    placeholderData: () => cachedLibraryRecord(queryClient, organizationId, folderId),
  });
  useRecentFile(folder.data?.entityId);
  const [creating, setCreating] = useState(false);
  const [sizeError, setSizeError] = useState<string | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const mutations = useFileLibraryMutations(organizationId);
  const storage = useQuery(fileStorageOptions(organizationId));
  const limit = useUploadLimit(organizationId);
  const canEdit =
    !searching &&
    (folderId
      ? !!folder.data && recordCapabilities("file_folder", folder.data).canEdit
      : view !== "shared");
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
  const items = list.data?.items ?? [];
  const layout = usePreference(preferences.filesLayout);
  const showDetails = (id: string) =>
    void navigate({ to: ".", search: (previous) => ({ ...previous, record: id }) });
  const showSearch = searchOpen || !!query || !!kind;
  const closeSearch = () => {
    setSearchOpen(false);
    filter({ search: undefined, fileKind: undefined, fileScope: undefined });
  };
  const createFolder = () => {
    mutations.create.reset();
    setCreating(true);
  };
  const viewName = fileViews.find((item) => item.key === view)?.label ?? "All files";
  const ListView = desktop ? FilesList : FilesMobileList;
  const Results = layout === "grid" ? FilesGrid : ListView;
  const emptyRoot = view === "shared" ? "Nothing shared with you yet" : "A place for your files";
  const empty =
    searching || kind
      ? {
          title: "No matching files",
          description: "Try a different search or clear your filters.",
          icon: Search,
          action: (
            <Button variant="outline" onClick={closeSearch}>
              Clear search and filters
            </Button>
          ),
        }
      : {
          title: folderId ? "This folder is empty" : emptyRoot,
          description: canEdit ? "Upload files or create a folder to get started." : undefined,
          icon: Folder,
          action:
            !desktop && canEdit ? (
              <PendingButton
                size="selection"
                pending={uploads.isPending}
                onClick={() => picker.current?.click()}
              >
                <Upload aria-hidden="true" /> Upload files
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
              view={view}
              folder={folder.data}
              searching={showSearch}
              onSearch={() => (showSearch ? closeSearch() : setSearchOpen(true))}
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
              title={folder.data?.name ?? (folderId ? "Folder" : viewName)}
              leading={
                <FilesBreadcrumbs
                  organizationId={organizationId}
                  folder={folder.data}
                  view={view}
                />
              }
              actions={
                <>
                  {folderId && (
                    <IconAction label="Folder details" onClick={() => showDetails(folderId)}>
                      <Info aria-hidden="true" />
                    </IconAction>
                  )}
                  {canEdit && (
                    <>
                      <Button variant="outline" size="sm" onClick={createFolder}>
                        <FolderPlus aria-hidden="true" /> New folder
                      </Button>
                      <PendingButton
                        size="sm"
                        pending={uploads.isPending}
                        onClick={() => picker.current?.click()}
                      >
                        <Upload aria-hidden="true" /> Upload files
                      </PendingButton>
                    </>
                  )}
                </>
              }
            />
          )
        }
        navigation={
          !desktop &&
          !folderId &&
          !showSearch && <FilesMobileNavigation organizationId={organizationId} view={view} />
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
        <FormMessage error={sizeError ?? uploads.error} />
        <FileDropZone
          label="Files"
          disabled={!canEdit || uploads.isPending}
          onFiles={upload}
          className="flex min-h-0 flex-1 flex-col"
        >
          <PageSection>
            {(desktop || showSearch) && (
              <div ref={searchToolbar}>
                <PageToolbar
                  search={{
                    label: "Search files",
                    placeholder:
                      folderId && !allFolders
                        ? "Search this folder"
                        : `Search ${viewName.toLowerCase()}`,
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
                      <IconAction size="icon-touch" label="Close file search" onClick={closeSearch}>
                        <X aria-hidden="true" />
                      </IconAction>
                    )
                  }
                />
              </div>
            )}
            {searching && (
              <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
                {folderId ? (
                  <>
                    <span>Search in</span>
                    <Button
                      size="sm"
                      touchTarget="coarse"
                      variant={allFolders ? "ghost" : "accent"}
                      aria-pressed={!allFolders}
                      onClick={() => filter({ fileScope: undefined })}
                    >
                      This folder
                    </Button>
                    <Button
                      size="sm"
                      touchTarget="coarse"
                      variant={allFolders ? "accent" : "ghost"}
                      aria-pressed={allFolders}
                      onClick={() => filter({ fileScope: "all" })}
                    >
                      {viewName}
                    </Button>
                  </>
                ) : (
                  <span>Search results in {viewName}</span>
                )}
              </div>
            )}
            <FileResults
              key={`${scope}:${pages.pageIndex}`}
              Results={Results}
              items={items}
              showDetails={showDetails}
              options={{
                organizationId,
                view,
                searching,
                loading: list.isPending,
                fetching: list.isFetching,
                error: list.error,
                onRetry: () => void list.refetch(),
                empty,
                pager: pages.pager("Files", list.data?.nextCursor, list.isFetching),
                tablePagination: pages.tablePagination(list.data?.nextCursor, { pageSize: 50 }),
              }}
            />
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
            await navigate({
              to: "/files",
              search: { workspaceId: organizationId, folderId: created.entityId, view },
            });
          }}
        />
      )}
    </>
  );
}

function FileResults({
  Results,
  items,
  options,
  showDetails,
}: {
  Results: typeof FilesGrid;
  items: LibraryRecord[];
  options: Omit<
    Parameters<typeof FilesGrid>[0],
    "items" | "actions" | "selected" | "onSelect" | "onDropItem"
  >;
  showDetails: (id: string) => void;
}) {
  const [selection, setSelection] = useState<FileSelection>({ ids: new Set() });
  const [move, setMove] = useState<{ items: LibraryRecord[]; initialFolder?: LibraryRecord }>();
  const selected = items.filter((item) => selection.ids.has(item.entityId));
  const clear = () => setSelection({ ids: new Set() });
  const touch = useCoarsePointer();
  const actions = (item: LibraryRecord, children?: ReactElement) => {
    if (children && touch) return children;
    return (
      <FileActions item={item} onDetails={() => showDetails(item.entityId)}>
        {children}
      </FileActions>
    );
  };
  return (
    <>
      {selected.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <IconAction
            label="Clear selection"
            size="icon-sm"
            touchTarget="coarse-square"
            onClick={clear}
          >
            <X />
          </IconAction>
          <span>{selected.length} selected</span>
          <Button
            variant="ghost"
            size="sm"
            touchTarget="coarse"
            onClick={() => setSelection({ ids: new Set(items.map((item) => item.entityId)) })}
          >
            Select page
          </Button>
          <Button
            size="sm"
            touchTarget="coarse"
            disabled={!selected.every(canMoveFile)}
            onClick={() => setMove({ items: selected })}
          >
            <FolderInput />
            Move
          </Button>
        </div>
      )}
      <Results
        {...options}
        items={items}
        selected={selection.ids}
        onSelect={(item, range) =>
          setSelection((previous) =>
            selectFile(
              previous,
              items.map((row) => row.entityId),
              item.entityId,
              range,
            ),
          )
        }
        onDropItem={(item, initialFolder) => {
          const moving = selection.ids.has(item.entityId) ? selected : [item];
          if (canMoveFilesTo(moving, initialFolder)) setMove({ items: moving, initialFolder });
        }}
        actions={actions}
      />
      {move && (
        <FileMoveDialog
          {...move}
          onClose={() => setMove(undefined)}
          onMoved={() => {
            clear();
            setMove(undefined);
          }}
        />
      )}
    </>
  );
}
