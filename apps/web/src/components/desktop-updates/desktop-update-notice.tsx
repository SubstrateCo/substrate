import type { DesktopUpdatesAPI } from "@substrate/contracts/desktop/updates-ipc";

import { useState } from "react";

import { updateNoticeContent, type UpdateNoticeAction } from "./update-notice-content";
import { UpdateRestartDialog } from "./update-restart-dialog";
import { UpdateToast } from "./update-toast";
import { useDesktopUpdates } from "@/hooks/desktop-updates/use-desktop-updates";
import { usePersistentToast } from "@/hooks/use-persistent-toast";
import { updatesBridge } from "@/lib/desktop/bridges";
import { useDesktopUpdateCommand, type DesktopUpdateCommand } from "@/queries/desktop/mutations";
import { toast } from "sonner";

const toastId = "desktop-update";
const commands: Record<UpdateNoticeAction, DesktopUpdateCommand> = {
  install: "install",
  download: "download",
  retry: "check",
};

export function DesktopUpdateNotice() {
  const bridge = updatesBridge();
  if (!bridge) return null;
  return <UpdateNoticeToast bridge={bridge} />;
}

function UpdateNoticeToast({ bridge }: { bridge: DesktopUpdatesAPI }) {
  const status = useDesktopUpdates(bridge);
  const { pending, run } = useDesktopUpdateCommand(bridge);
  const [dismissedKey, setDismissedKey] = useState<string>();
  const content = status && updateNoticeContent(status);
  const shown = content && content.key !== dismissedKey ? content : null;
  usePersistentToast(
    toastId,
    shown ? (
      <UpdateToast
        content={shown}
        pending={pending}
        onClose={() => toast.dismiss(toastId)}
        onAction={() => {
          if (shown.action) run(commands[shown.action.kind]);
        }}
      />
    ) : null,
    () => {
      if (shown) setDismissedKey(shown.key);
    },
  );
  return status?.state.status === "installing" ? (
    <UpdateRestartDialog version={status.state.version} />
  ) : null;
}
