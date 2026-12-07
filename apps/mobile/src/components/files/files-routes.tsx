import { useEffect, useState } from "react";

import { FileDetail } from "./file-detail";
import { FilesBrowser } from "./files-browser";
import { WorkspaceScreen } from "@/components/workspace/screen";
import type { FilesView } from "@/features/files/queries";
import { filesHref, filesViewParam } from "@/features/files/routes";
import { useWorkspace } from "@/features/workspace/context";
import { asHref } from "@/features/workspace/routes";
import { useWorkspaceNavigation } from "@/features/workspace/use-workspace-navigation";
import { firstParam } from "@/lib/navigation";
import { router, useLocalSearchParams } from "expo-router";

/**
 * The Files tab's start: a view of the library. A link to a folder or file (`?folderId=`,
 * `?fileId=`) pushes it on top, so Back returns here.
 */
export function FilesHomeRoute() {
  const { userId, organizationId } = useWorkspace();
  const params = useLocalSearchParams<{ folderId?: string; fileId?: string }>();
  const folderId = firstParam(params.folderId);
  const fileId = firstParam(params.fileId);
  const [view, setView] = useState<FilesView>("all");
  useEffect(() => {
    if (!folderId && !fileId) return;
    router.setParams({ folderId: undefined, fileId: undefined });
    if (folderId) router.push(asHref(filesHref.folder(folderId)));
    if (fileId) router.push(asHref(filesHref.file(fileId)));
  }, [folderId, fileId]);
  return (
    <WorkspaceScreen testID="files-screen">
      <FilesBrowser scope={{ userId, organizationId }} view={view} onViewChange={setView} />
    </WorkspaceScreen>
  );
}

export function FolderRoute() {
  const { userId, organizationId } = useWorkspace();
  const navigation = useWorkspaceNavigation();
  const params = useLocalSearchParams<{ folderId?: string; view?: string }>();
  const folderId = firstParam(params.folderId);
  return (
    <WorkspaceScreen testID="folder-screen">
      <FilesBrowser
        key={folderId}
        scope={{ userId, organizationId }}
        view={filesViewParam(firstParam(params.view))}
        folderId={folderId}
        onBack={() => navigation.back()}
      />
    </WorkspaceScreen>
  );
}

export function FileRoute() {
  const { userId, organizationId } = useWorkspace();
  const navigation = useWorkspaceNavigation();
  const params = useLocalSearchParams<{ fileId?: string }>();
  const fileId = firstParam(params.fileId) ?? "";
  return (
    <WorkspaceScreen testID="file-screen">
      <FileDetail
        scope={{ userId, organizationId }}
        recordId={fileId}
        onClose={() => navigation.back()}
        onOpenRecord={navigation.openRecord}
        onOpenConversation={navigation.openConversation}
      />
    </WorkspaceScreen>
  );
}
