import { useQuery } from "@tanstack/react-query";

import { useState, type ReactNode } from "react";

import { ContentNotice } from "@/components/feedback/content-notice";
import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { NativeField } from "@/components/forms/native-form";
import { Button } from "@/components/ui/button";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { deviceWorkspacesOptions, useSetDeviceWorkspace } from "@/queries/device/workspaces";
import { ArrowLeft, Folder, FolderOpen } from "lucide-react";

export function RemoteWorkspaceBrowser({
  deviceId,
  deviceName,
  agentId,
  onClose,
}: {
  deviceId: string;
  deviceName: string;
  agentId: string;
  onClose: () => void;
}) {
  const { userId, organizationId } = useWorkspaceScope();
  const [path, setPath] = useState<string>();
  const [input, setInput] = useState("");
  const [history, setHistory] = useState<Array<string | undefined>>([]);
  const folders = useQuery(deviceWorkspacesOptions(userId, organizationId, deviceId, path));
  const save = useSetDeviceWorkspace(organizationId, deviceId, agentId);
  function browse(next: string) {
    setHistory((previous) => [...previous, path]);
    setPath(next);
    setInput(next);
  }
  let content: ReactNode;
  if (folders.isPending)
    content = (
      <p role="status" className="text-sm text-muted-foreground">
        Loading folders…
      </p>
    );
  else if (folders.isError)
    content = (
      <ContentNotice
        variant="compact"
        icon={FolderOpen}
        title="Couldn’t open this folder"
        description="Check that the device is online and the folder is accessible."
        action={
          <Button type="button" variant="outline" onClick={() => void folders.refetch()}>
            Try again
          </Button>
        }
      />
    );
  else
    content = (
      <div className="max-h-72 divide-y overflow-y-auto" aria-label="Folders">
        {folders.data
          .filter((entry) => entry.directory)
          .map((entry) => (
            <div key={entry.path} className="py-1">
              <Button type="button" variant="ghost" onClick={() => browse(entry.path)}>
                <Folder aria-hidden />
                <span className="truncate">{entry.name}</span>
              </Button>
            </div>
          ))}
        {!folders.data.length && (
          <p className="py-3 text-sm text-muted-foreground">
            No subfolders. You can use this folder.
          </p>
        )}
      </div>
    );
  return (
    <FormDialog
      title="Choose working folder"
      saveLabel="Use this folder"
      description={`Browse folders on ${deviceName}. The agent will use the folder you choose for its work.`}
      nativeValidation
      pending={save.isPending}
      disabled={!input.trim()}
      error={save.error}
      onClose={onClose}
      onSubmit={() => {
        if (input.trim()) save.mutate(input.trim(), { onSuccess: onClose });
      }}
    >
      <NativeField
        id="device-folder-path"
        label="Folder path"
        value={input}
        onChange={(event) => setInput(event.target.value)}
      />
      <div className="flex items-center gap-2">
        <Button
          type="button"
          variant="ghost"
          disabled={!history.length}
          onClick={() => {
            const previous = history.at(-1);
            setHistory((entries) => entries.slice(0, -1));
            setPath(previous);
            setInput(previous ?? "");
          }}
        >
          <ArrowLeft aria-hidden /> Back
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={!input.trim()}
          onClick={() => browse(input.trim())}
        >
          Browse
        </Button>
      </div>
      {content}
    </FormDialog>
  );
}
