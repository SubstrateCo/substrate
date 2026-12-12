import { useMutation } from "@tanstack/react-query";

import { useState } from "react";

import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { SettingsCard, SettingsRow } from "@/components/layout/settings-section";
import { Button } from "@/components/ui/button";
import {
  clearDownloadedMedia,
  recoverDeviceCache,
  workspaceCacheAvailable,
} from "@/queries/workspace-cache";
import { toast } from "sonner";

export function DownloadedMediaSettings() {
  const [confirming, setConfirming] = useState(false);
  const available = workspaceCacheAvailable();
  const recovery = useMutation({
    mutationFn: recoverDeviceCache,
    networkMode: "always",
    retry: false,
    onError: () =>
      toast.error("Couldn’t start recovery. Use Clear Device Cache and Reload in the View menu."),
  });
  const clear = useMutation({
    mutationFn: clearDownloadedMedia,
    networkMode: "always",
    retry: false,
    onSuccess: () => {
      setConfirming(false);
      toast.success("Downloaded images and other HTTP cache cleared.");
    },
  });
  return (
    <>
      <SettingsCard title="This desktop device">
        <SettingsRow
          label="Downloaded images"
          description="Clears downloaded images and other Chromium HTTP cache across this desktop device, not just this workspace. This is separate from the workspace sizes above."
          control={
            <Button
              type="button"
              variant="destructive-ghost"
              size="sm"
              disabled={!available || clear.isPending}
              onClick={() => {
                clear.reset();
                setConfirming(true);
              }}
            >
              Clear downloaded images
            </Button>
          }
        />
        <SettingsRow
          label="Reset device cache"
          description="Clear cached data and previews for every workspace and reload the app. Saved drafts, sign-in and agent history stay on this device. Also available from the tray icon or View menu."
          control={
            <Button
              type="button"
              variant="destructive-ghost"
              size="sm"
              disabled={!available || recovery.isPending || clear.isPending}
              onClick={() => recovery.mutate()}
            >
              Clear device cache and reload
            </Button>
          }
        />
      </SettingsCard>
      {confirming && (
        <ConfirmDialog
          destructive
          title="Clear downloaded images?"
          description="Downloaded images and other Chromium HTTP cache will be cleared across this desktop device, including other workspaces. Credentials, cookies, local storage, workspace records, and drafts stay unchanged. Files download again when needed; this may require a connection."
          confirmLabel={clear.isError ? "Try again" : "Clear downloaded images"}
          pending={clear.isPending}
          error={clear.isError ? "Couldn’t clear downloaded images." : undefined}
          errorDescription="Your credentials and local storage are unchanged. Try again."
          onConfirm={() => clear.mutate()}
          onClose={() => setConfirming(false)}
        />
      )}
    </>
  );
}
