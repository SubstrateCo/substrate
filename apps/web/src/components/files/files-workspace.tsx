import { atLeast } from "@substrate/contracts/access/levels";
import { listLibrary } from "@substrate/contracts/files/library";

import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";

import { useRef, useState } from "react";

import { FileNameDialog } from "./file-dialogs";
import { FileList } from "./file-list";
import { uploadAttachment } from "@/api/files/attachments";
import { FileDropZone } from "@/components/attachments/file-drop-zone";
import { FormMessage } from "@/components/feedback/form-message";
import { IconAction } from "@/components/feedback/icon-action";
import { PendingButton } from "@/components/feedback/pending-button";
import { PageHeader, BackLink } from "@/components/layout/page-header";
import {
  PageLayout,
  PageContent,
  PageSection,
  PageToolbar,
  PageSidebar,
  PageSidebarHeader,
  PageSidebarContent,
  SidebarNav,
} from "@/components/layout/page-layout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import {
  fileLibraryOptions,
  fileRecordOptions,
  useFileLibraryMutations,
} from "@/queries/files/library";
import { Files, Info, Plus, Upload, Users, UserRound } from "lucide-react";

export function FilesWorkspace({
  folderId,
  view,
}: {
  folderId?: string;
  view: "all" | "mine" | "shared";
}) {
  const { organizationId } = useWorkspaceScope();
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<"file" | "folder" | undefined>();
  const [cursors, setCursors] = useState<(string | undefined)[]>([undefined]);
  const [pageIndex, setPageIndex] = useState(0);
  const input = listLibrary.parse({
    parentFolderId: query ? undefined : (folderId ?? null),
    view,
    query: query || undefined,
    kind,
    cursor: cursors[pageIndex],
  });
  const list = useQuery(fileLibraryOptions(organizationId, input));
  const folder = useQuery(fileRecordOptions(organizationId, folderId));
  const [creating, setCreating] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<Error | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const mutations = useFileLibraryMutations(organizationId);
  const canEdit = !folderId || atLeast(folder.data?.level, "edit");
  const resetPage = () => {
    setCursors([undefined]);
    setPageIndex(0);
  };
  async function upload(files: File[]) {
    if (!canEdit || uploading) return;
    setUploading(true);
    setUploadError(null);
    try {
      for (const file of files) {
        const fileId = await uploadAttachment(file, new AbortController().signal, () => {});
        await mutations.save.mutateAsync({
          requestId: crypto.randomUUID(),
          file: { type: "uploaded_file", fileId },
          parentFolderId: folderId ?? null,
        });
      }
    } catch (error) {
      setUploadError(error instanceof Error ? error : new Error("Upload failed. Try again."));
    } finally {
      setUploading(false);
    }
  }
  const items = [...(list.data?.items ?? [])].sort(
    (a, b) =>
      Number(b.entityType === "file_folder") - Number(a.entityType === "file_folder") ||
      a.name.localeCompare(b.name),
  );
  let title = "All files";
  if (view === "mine") title = "My files";
  if (view === "shared") title = "Shared with me";
  if (folderId) title = folder.data?.name ?? "Folder";
  return (
    <PageLayout id="files" aria-label="Files application">
      <PageSidebar aria-label="Files">
        <PageSidebarHeader title="Files" className="max-md:hidden" />
        <PageSidebarContent>
          <SidebarNav
            label="File views"
            items={[
              {
                key: "all",
                label: "All files",
                icon: Files,
                current: view === "all",
                link: { to: "/files", search: { workspaceId: organizationId } },
              },
              {
                key: "mine",
                label: "My files",
                icon: UserRound,
                current: view === "mine",
                link: { to: "/files", search: { workspaceId: organizationId, view: "mine" } },
              },
              {
                key: "shared",
                label: "Shared with me",
                icon: Users,
                current: view === "shared",
                link: { to: "/files", search: { workspaceId: organizationId, view: "shared" } },
              },
            ]}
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
          title={title}
          actions={
            <>
              {folderId && (
                <IconAction
                  label="Folder details"
                  onClick={() =>
                    void navigate({
                      to: ".",
                      search: (previous) => ({ ...previous, record: folderId }),
                    })
                  }
                >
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
            void upload(Array.from(event.target.files ?? []));
            event.target.value = "";
          }}
        />
        <FormMessage error={uploadError} />
        <FileDropZone
          label="Files"
          disabled={!canEdit || uploading}
          onFiles={(files) => void upload(files)}
        >
          <PageSection>
            <PageToolbar>
              <Input
                type="search"
                aria-label="Search files"
                placeholder="Search files and folders"
                className="w-80 max-w-full"
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value);
                  resetPage();
                }}
              />
              <NativeSelect
                aria-label="File type"
                value={kind ?? "all"}
                onChange={(event) => {
                  const value = event.target.value;
                  setKind(value === "file" || value === "folder" ? value : undefined);
                  resetPage();
                }}
              >
                <NativeSelectOption value="all">All types</NativeSelectOption>
                <NativeSelectOption value="folder">Folders</NativeSelectOption>
                <NativeSelectOption value="file">Files</NativeSelectOption>
              </NativeSelect>
            </PageToolbar>
            <FileList
              organizationId={organizationId}
              items={items}
              loading={list.isPending}
              error={list.error}
              onRetry={() => void list.refetch()}
              pageIndex={pageIndex}
              hasNextPage={!!list.data?.nextCursor}
              onPageChange={(index) => {
                if (index > pageIndex)
                  setCursors((before) => [
                    ...before.slice(0, index),
                    list.data?.nextCursor ?? undefined,
                  ]);
                setPageIndex(index);
              }}
            />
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
              resetPage();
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
