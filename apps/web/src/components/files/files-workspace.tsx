import { recordCapabilities } from "@substrate/contracts/access/capabilities";
import {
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
  type FilesViewProps,
} from "./file-presentation";
import { selectFile, type FileSelection } from "./file-selection";
import { useRecentFile } from "./file-shortcuts";
import { FilesBreadcrumbs } from "./files-breadcrumbs";
import { FilesGrid } from "./files-grid";
import { FilesList } from "./files-list";
import { FilesMobileHeader, FilesMobileNavigation } from "./files-mobile-header";
import { FilesMobileList } from "./files-mobile-list";
import { useCreateFolder } from "./use-create-folder";
import { uploadAttachment } from "@/api/files/attachments";
import { FileDropZone } from "@/components/attachments/file-drop-zone";
import { useCursorPages } from "@/components/data-table/pagination/use-cursor-pages";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { FormMessage } from "@/components/feedback/dialogs/form-message";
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
import { useLabels } from "@/queries/labels";
import {
  Folder,
  FolderInput,
  FolderPlus,
  Info,
  LayoutGrid,
  List,
  Search,
  Tag,
  Upload,
  X,
} from "lucide-react";

const layouts = [
  { value: "list", label: "List", icon: List },
  { value: "grid", label: "Thumbnails", icon: LayoutGrid },
] as const;

type Filters = {
  search?: string;
  fileKind?: ListLibrary["kind"];
  fileLabelIds?: string[];
  fileScope?: "all";
};

type WorkspaceProps = {
  folderId?: string;
  view: ListLibrary["view"];
  query: string;
  kind?: ListLibrary["kind"];
  labelIds?: string[];
  allFolders?: boolean;
};

export function FilesWorkspace(props: WorkspaceProps) {
  const { folderId, view } = props;
  const { organizationId } = useWorkspaceScope();
  const desktop = useMinWidth("md");
  const navigate = useNavigate({ from: "/files/" });
  const { scope, folder, canEdit, results, viewName, title } = useDirectory(organizationId, props);
  const mutations = useFileLibraryMutations(organizationId);
  const storage = useQuery(fileStorageOptions(organizationId));
  const { upload, uploading, disabled, picker, pickFiles } = useFileUploads(
    organizationId,
    folderId,
    canEdit,
    mutations.save,
  );
  const layout = usePreference(preferences.filesLayout);
  const showDetails = (id: string) =>
    void navigate({ to: ".", search: (previous) => ({ ...previous, record: id }) });
  const createFolder = useCreateFolder(mutations.create, folderId ?? null, (id) =>
    navigate({ to: "/files", search: { workspaceId: organizationId, folderId: id, view } }),
  );
  const { toolbar, showSearch, toggleSearch, closeSearch } = useFilesToolbar(
    props,
    desktop,
    layout,
    viewName,
  );
  const actions = { canEdit, uploading, onUpload: pickFiles };
  return (
    <>
      <PageView
        header={
          !desktop ? (
            <FilesMobileHeader
              organizationId={organizationId}
              view={view}
              folder={folder}
              searching={showSearch}
              onSearch={toggleSearch}
              {...actions}
              onCreate={createFolder.open}
              onDetails={() => folderId && showDetails(folderId)}
              layout={layout}
              onLayoutChange={preferences.filesLayout.write}
              storage={storage.data}
            />
          ) : (
            <PageHeader
              title={title}
              leading={
                <FilesBreadcrumbs organizationId={organizationId} folder={folder} view={view} />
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
                      <Button variant="outline" size="sm" onClick={createFolder.open}>
                        <FolderPlus aria-hidden="true" /> New folder
                      </Button>
                      <PendingButton size="sm" pending={uploading} onClick={pickFiles}>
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
        {picker}
        <FileDropZone
          label="Files"
          disabled={disabled}
          onFiles={upload}
          className="flex min-h-0 flex-1 flex-col"
        >
          <PageSection>
            {toolbar}
            <FileResults
              key={scope}
              {...results}
              desktop={desktop}
              layout={layout}
              showDetails={showDetails}
              empty={emptyFiles(props, actions, desktop, closeSearch, results.searching)}
            />
          </PageSection>
        </FileDropZone>
      </PageView>
      {createFolder.dialog}
    </>
  );
}

function directoryInfo(
  { folderId, view }: WorkspaceProps,
  searching: boolean,
  folder?: LibraryRecord,
) {
  const viewName = fileViews.find((item) => item.key === view)?.label ?? "All files";
  const title = folder?.name ?? (folderId ? "Folder" : viewName);
  const canEdit =
    !searching &&
    (folderId ? !!folder && recordCapabilities("file_folder", folder).canEdit : view !== "shared");
  return { viewName, title, canEdit };
}

function useDirectory(organizationId: string, props: WorkspaceProps) {
  const { folderId, query, kind, labelIds, view, allFolders = false } = props;
  const text = query.trim();
  const searching = !!text || !!labelIds;
  const globalSearch = searching && (allFolders || !folderId);
  const scope = hashKey([organizationId, folderId, view, text, kind, labelIds, allFolders]);
  const pages = useCursorPages<string>(scope);
  const input = listLibrary.parse({
    parentFolderId: globalSearch ? undefined : (folderId ?? null),
    view,
    query: text || undefined,
    kind,
    labelIds,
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
  const { items = [], nextCursor } = list.data ?? {};
  return {
    scope: `${scope}:${pages.pageIndex}`,
    folder: folder.data,
    ...directoryInfo(props, searching, folder.data),
    results: {
      organizationId,
      view,
      searching,
      items,
      loading: list.isPending,
      fetching: list.isFetching,
      error: list.error,
      onRetry: () => void list.refetch(),
      pager: pages.pager("Files", nextCursor, list.isFetching),
      tablePagination: pages.tablePagination(nextCursor, { pageSize: 50 }),
    },
  };
}

function useFileUploads(
  organizationId: string,
  folderId: string | undefined,
  canEdit: boolean,
  save: ReturnType<typeof useFileLibraryMutations>["save"],
) {
  const [sizeError, setSizeError] = useState<string | null>(null);
  const queryClient = useQueryClient();
  const limit = useUploadLimit(organizationId);
  const uploads = useMutation({
    mutationFn: async (files: File[]) => {
      for (const file of files) {
        const fileId = await uploadAttachment(file, new AbortController().signal, () => {});
        await save.mutateAsync({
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
  const disabled = !canEdit || uploads.isPending;
  const upload = (files: File[]) => {
    if (disabled) return;
    if (files.some((file) => !file.size || file.size > limit.bytes)) {
      setSizeError(`Choose files between 1 byte and ${limit.label} each.`);
      return;
    }
    setSizeError(null);
    uploads.mutate(files);
  };
  const picker = useRef<HTMLInputElement>(null);
  return {
    upload,
    uploading: uploads.isPending,
    disabled,
    pickFiles: () => picker.current?.click(),
    picker: (
      <>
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
      </>
    ),
  };
}

function emptyFiles(
  { view, folderId, kind }: WorkspaceProps,
  { canEdit, uploading, onUpload }: { canEdit: boolean; uploading: boolean; onUpload: () => void },
  desktop: boolean,
  closeSearch: () => void,
  searching: boolean,
) {
  const emptyRoot = view === "shared" ? "Nothing shared with you yet" : "A place for your files";
  return searching || kind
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
            <PendingButton size="selection" pending={uploading} onClick={onUpload}>
              <Upload aria-hidden="true" /> Upload files
            </PendingButton>
          ) : undefined,
      };
}

function useFilesToolbar(
  { folderId, query, kind, labelIds, allFolders = false }: WorkspaceProps,
  desktop: boolean,
  layout: "list" | "grid",
  viewName: string,
) {
  const [searchOpen, setSearchOpen] = useState(false);
  const { organizationId } = useWorkspaceScope();
  const labels = useLabels(organizationId);
  const navigate = useNavigate({ from: "/files/" });
  const filter = (next: Filters) => {
    void navigate({
      to: "/files",
      search: (previous) => ({ ...previous, ...next }),
      replace: true,
      resetScroll: false,
    });
  };
  const showSearch = searchOpen || !!query || !!kind || !!labelIds;
  const closeSearch = () => {
    setSearchOpen(false);
    filter({
      search: undefined,
      fileKind: undefined,
      fileLabelIds: undefined,
      fileScope: undefined,
    });
  };
  const toggleSearch = () => (showSearch ? closeSearch() : setSearchOpen(true));
  const searchToolbar = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (searchOpen) searchToolbar.current?.querySelector("input")?.focus();
  }, [searchOpen]);
  const toolbar = (
    <>
      {(desktop || showSearch) && (
        <div ref={searchToolbar}>
          <PageToolbar
            search={{
              label: "Search files",
              placeholder:
                folderId && !allFolders ? "Search this folder" : `Search ${viewName.toLowerCase()}`,
              value: query,
              onChange: (value) => filter({ search: value || undefined }),
            }}
            filters={
              <FilterBar
                fields={[
                  ...fileFilterFields,
                  {
                    id: "label",
                    label: "Label",
                    icon: Tag,
                    kind: "option",
                    multiple: true,
                    loading: labels.isPending,
                    error: labels.isError ? "Couldn’t load labels" : undefined,
                    options: (labels.data ?? [])
                      .filter((label) => !label.archived)
                      .map(({ id, name }) => ({ value: id, label: name })),
                  },
                ]}
                value={fileFilterValue(kind, labelIds)}
                onValueChange={(value) =>
                  filter({
                    fileKind: fileKindFromFilterValue(value),
                    fileLabelIds: value.label?.values.length ? [...value.label.values] : undefined,
                  })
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
      {(!!query.trim() || !!labelIds) && (
        <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          {folderId ? (
            <>
              <span>Search in</span>
              {[
                { fileScope: undefined, label: "This folder", selected: !allFolders },
                { fileScope: "all" as const, label: viewName, selected: allFolders },
              ].map(({ fileScope, label, selected }) => (
                <Button
                  key={label}
                  size="sm"
                  touchTarget="coarse"
                  variant={selected ? "accent" : "ghost"}
                  aria-pressed={selected}
                  onClick={() => filter({ fileScope })}
                >
                  {label}
                </Button>
              ))}
            </>
          ) : (
            <span>Search results in {viewName}</span>
          )}
        </div>
      )}
    </>
  );
  return { toolbar, showSearch, toggleSearch, closeSearch };
}

function FileResults({
  desktop,
  layout,
  items,
  showDetails,
  ...options
}: Omit<FilesViewProps, "actions" | "selected" | "onSelect" | "onDropItem"> & {
  desktop: boolean;
  layout: "list" | "grid";
  showDetails: (id: string) => void;
}) {
  const ListView = desktop ? FilesList : FilesMobileList;
  const Results = layout === "grid" ? FilesGrid : ListView;
  const [selection, setSelection] = useState<FileSelection>({ ids: new Set() });
  const [move, setMove] = useState<{ items: LibraryRecord[]; initialFolder?: LibraryRecord }>();
  const selected = items.filter((item) => selection.ids.has(item.entityId));
  const pageIds = () => items.map((item) => item.entityId);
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
            onClick={() => setSelection({ ids: new Set(pageIds()) })}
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
          setSelection((previous) => selectFile(previous, pageIds(), item.entityId, range))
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
