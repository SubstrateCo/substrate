import { useId } from "react";

import { PendingButton } from "@/components/feedback/actions/pending-button";
import { FormMessage } from "@/components/feedback/dialogs/form-message";
import { GroupTitle, SettingsRow } from "@/components/layout/settings-section";

export type WorkingFolder =
  | { kind: "here"; path: string | null; reading: boolean }
  | { kind: "elsewhere"; deviceName: string | null };

function folderDetail(folder: WorkingFolder) {
  if (folder.kind === "elsewhere")
    return folder.deviceName
      ? `Open settings on ${folder.deviceName} to change it.`
      : "Open settings on the desktop it runs on to change it.";
  if (folder.reading) return "Reading this agent’s folder";
  return folder.path ?? "Its own folder in Substrate.";
}

export function AgentWorkingFolderView({
  folder,
  choosing,
  clearing,
  error,
  onChoose,
  onClear,
}: {
  folder: WorkingFolder;
  choosing: boolean;
  clearing: boolean;
  error?: Error | null;
  onChoose: () => void;
  onClear: () => void;
}) {
  const id = useId();
  const busy = choosing || clearing;
  return (
    <section aria-labelledby={`${id}-title`} className="grid min-w-0 gap-3">
      <GroupTitle
        id={`${id}-title`}
        title="Working folder"
        description="Where it reads and writes files on its desktop."
      />
      <div className="grid min-w-0 border-y">
        <SettingsRow
          label="Folder"
          description={<span className="break-all">{folderDetail(folder)}</span>}
          control={
            folder.kind === "here" && (
              <>
                {folder.path && (
                  <PendingButton
                    size="sm"
                    variant="ghost"
                    pending={clearing}
                    disabled={busy}
                    onClick={onClear}
                  >
                    Use its own folder
                  </PendingButton>
                )}
                <PendingButton
                  size="sm"
                  variant="outline"
                  pending={choosing}
                  disabled={busy || folder.reading}
                  onClick={onChoose}
                >
                  Choose folder
                </PendingButton>
              </>
            )
          }
        />
      </div>
      <FormMessage
        error={error}
        errorDescription="We couldn’t use that folder. Choose a folder outside Substrate’s own folders."
      />
    </section>
  );
}
