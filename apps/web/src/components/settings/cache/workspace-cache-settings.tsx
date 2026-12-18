import { onlineManager, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { useState, useSyncExternalStore } from "react";

import { PendingButton } from "@/components/feedback/actions/pending-button";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { ErrorState } from "@/components/feedback/states/error-state";
import {
  SettingsCard,
  SettingsNote,
  SettingsRow,
  SettingsSection,
} from "@/components/layout/settings";
import { Button } from "@/components/ui/button";
import { formatStorageBytes } from "@/lib/files/format-size";
import { queryKeys } from "@/queries/keys";
import { useRealtimeLive } from "@/queries/realtime/health";
import {
  clearDownloadedMedia,
  recoverDeviceCache,
  refreshWorkspaceCache,
  workspaceCacheAvailable,
  workspaceCacheStats,
} from "@/queries/workspace-cache";
import { HardDrive, RefreshCw } from "lucide-react";
import { toast } from "sonner";

type CacheScope = "messaging" | "projects" | "all";
const scopeLabels: Record<CacheScope, string> = {
  messaging: "messaging cache",
  projects: "projects cache",
  all: "all workspace cache",
};
const subscribeOnline = (callback: () => void) => onlineManager.subscribe(callback);
const getOnline = () => onlineManager.isOnline();

export function WorkspaceCacheSettings({ organizationId }: { organizationId: string | null }) {
  return (
    <SettingsSection
      title="Local cache"
      description="Saved workspace data helps messages and projects open faster on this device."
    >
      {organizationId ? (
        <WorkspaceCacheControls key={organizationId} organizationId={organizationId} />
      ) : (
        <SettingsCard>
          <ContentNotice
            variant="compact"
            icon={HardDrive}
            title="No workspace selected"
            description="Open a workspace to manage its local cache."
          />
        </SettingsCard>
      )}
      {workspaceCacheAvailable() && <DownloadedMediaSettings />}
    </SettingsSection>
  );
}

function WorkspaceCacheControls({ organizationId }: { organizationId: string }) {
  const client = useQueryClient();
  const online = useSyncExternalStore(subscribeOnline, getOnline, () => true);
  const live = useRealtimeLive(organizationId);
  const [scope, setScope] = useState<CacheScope | null>(null);
  const [refreshState, setRefreshState] = useState<"idle" | "pending" | "error">("idle");
  const available = workspaceCacheAvailable();
  const stats = useQuery({
    queryKey: [...queryKeys.organization(organizationId), "local-cache-storage"],
    queryFn: () => workspaceCacheStats(organizationId),
    enabled: available,
    networkMode: "always",
    retry: false,
    meta: { refreshError: "Couldn’t update local cache sizes. Check storage to try again." },
  });
  async function clearCache(target: CacheScope) {
    if (refreshState === "pending") return;
    setRefreshState("pending");
    try {
      await refreshWorkspaceCache(client, organizationId, target === "all" ? undefined : target);
      setRefreshState("idle");
      setScope(null);
      toast.success("Local cache cleared. Drafts are unchanged.");
    } catch {
      setRefreshState("error");
    } finally {
      if (available) void stats.refetch();
    }
  }
  const storageStats = available ? stats.data : null;
  const pending = refreshState === "pending";
  const scopes = [
    { scope: "messaging", label: "Messaging", bytes: storageStats?.messaging },
    { scope: "projects", label: "Projects", bytes: storageStats?.projects },
    {
      scope: "all",
      label: "Total workspace cache",
      bytes: storageStats ? storageStats.messaging + storageStats.projects : undefined,
    },
  ] as const;
  const missingSize =
    storageStats === null ? "In memory" : <span role="status">Reading storage…</span>;
  let syncStatus = "Offline · Reconnect before clearing saved data.";
  if (online)
    syncStatus = live
      ? "Live · Workspace changes are synced through the realtime connection."
      : "Not live · Waiting for the workspace connection to sync.";
  let content = (
    <>
      <SettingsRow
        label="Sync status"
        description={<span role="status">{syncStatus}</span>}
        control={
          storageStats !== null && (
            <PendingButton
              type="button"
              variant="outline"
              size="sm"
              pending={stats.isFetching}
              disabled={pending}
              onClick={() => void stats.refetch()}
            >
              <RefreshCw aria-hidden="true" />
              Check storage
            </PendingButton>
          )
        }
      />
      <div className="min-w-0 divide-y">
        {scopes.map(({ scope: target, label, bytes }) => (
          <SettingsRow
            key={target}
            label={label}
            description={bytes === undefined ? missingSize : formatStorageBytes(bytes)}
            control={
              <Button
                type="button"
                variant="destructive-ghost"
                size="sm"
                disabled={storageStats === undefined || pending}
                onClick={() => {
                  setRefreshState("idle");
                  setScope(target);
                }}
              >
                {target === "all" ? "Clear all cache" : `Clear ${label.toLowerCase()} cache`}
              </Button>
            }
          />
        ))}
      </div>
      <SettingsNote icon={<HardDrive aria-hidden="true" />}>
        {storageStats !== null &&
          "Cache sizes count saved messages and projects, not total device storage. "}
        Clearing affects only this workspace. Drafts and server data are kept.
      </SettingsNote>
    </>
  );
  if (available && stats.data?.available === false) {
    content = (
      <ContentNotice
        variant="compact"
        icon={HardDrive}
        title="Local cache unavailable"
        description="This device does not currently provide workspace cache storage. Your workspace data and drafts are unchanged."
        action={
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={stats.isFetching}
            onClick={() => void stats.refetch()}
          >
            Try again
          </Button>
        }
      />
    );
  } else if (stats.isError && !stats.data) {
    content = (
      <ErrorState
        variant="compact"
        title="Couldn’t read local storage"
        description="Your workspace data and drafts are unchanged."
        onRetry={() => void stats.refetch()}
      />
    );
  }
  return (
    <>
      <SettingsCard title="This workspace on this device">{content}</SettingsCard>
      {scope && (
        <ConfirmDialog
          destructive
          title={`Clear ${scopeLabels[scope]}?`}
          description="Only saved copies for this workspace on this device will be cleared. Server data, drafts, and other workspaces stay unchanged. Open views refresh without restarting the app."
          confirmLabel={refreshState === "error" ? "Try again" : "Clear cache"}
          pending={pending}
          error={
            refreshState === "error"
              ? "Couldn’t finish clearing and refreshing the cache."
              : undefined
          }
          errorDescription="Drafts are unchanged. Check your connection and wait for pending changes to finish, then try again."
          status={
            online
              ? "Fresh data will be requested from the server."
              : "You’re offline. Reconnect, then try again to clear and refresh the cache."
          }
          onConfirm={() => void clearCache(scope)}
          onClose={() => setScope(null)}
        />
      )}
    </>
  );
}

function DownloadedMediaSettings() {
  const [confirming, setConfirming] = useState(false);
  const available = workspaceCacheAvailable();
  const recovery = useMutation({
    meta: {
      errorMessage: "Couldn’t start recovery. Use Clear Device Cache and Reload in the View menu.",
    },
    mutationFn: recoverDeviceCache,
    networkMode: "always",
    retry: false,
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
