import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { useState, type ReactNode } from "react";

import { PendingButton } from "@/components/feedback/actions/pending-button";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { ErrorState } from "@/components/feedback/states/error-state";
import {
  GroupTitle,
  SettingsCard,
  SettingsRow,
  SettingsSection,
} from "@/components/layout/settings";
import { Button } from "@/components/ui/button";
import { formatStorageAmount, formatStorageBytes } from "@/lib/files/format-size";
import { queryKeys } from "@/queries/keys";
import { useOnline, useRealtimeLive } from "@/queries/realtime/health";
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
const storageKey = "local-cache-storage";
const scopeLabels: Record<CacheScope, string> = {
  messaging: "messaging cache",
  projects: "projects cache",
  all: "all workspace cache",
};

export function WorkspaceCacheSettings({ organizationId }: { organizationId: string | null }) {
  return (
    <SettingsSection title="Local cache">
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
  const online = useOnline();
  const live = useRealtimeLive(organizationId);
  const [scope, setScope] = useState<CacheScope | null>(null);
  const [refreshState, setRefreshState] = useState<"idle" | "pending" | "error">("idle");
  const available = workspaceCacheAvailable();
  const stats = useQuery({
    queryKey: [...queryKeys.organization(organizationId), storageKey],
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
    }
    if (available) void stats.refetch();
  }
  const storageStats = available ? stats.data : null;
  const pending = refreshState === "pending";
  const scopes = [
    { scope: "messaging", label: "Messaging", bytes: storageStats?.messaging },
    { scope: "projects", label: "Projects", bytes: storageStats?.projects },
  ] as const;
  const missingSize =
    storageStats === null ? "In memory" : <span role="status">Reading storage…</span>;
  const totalBytes = storageStats ? storageStats.messaging + storageStats.projects : undefined;
  let syncStatus = "Offline · Reconnect to clear cache";
  if (online) syncStatus = live ? "Live sync connected" : "Waiting for live sync";
  const clearButton = (target: CacheScope, label: string, accessibleLabel: string) => (
    <Button
      type="button"
      variant="outline"
      size="sm"
      aria-label={accessibleLabel}
      disabled={storageStats === undefined || pending}
      onClick={() => {
        setRefreshState("idle");
        setScope(target);
      }}
    >
      {label}
    </Button>
  );
  let content: ReactNode;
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
  } else {
    content = (
      <>
        <GroupTitle
          title="This workspace"
          description={<span role="status">{syncStatus}</span>}
          actions={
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
              description={
                bytes === undefined ? (
                  missingSize
                ) : (
                  <span title={formatStorageBytes(bytes)}>{formatStorageAmount(bytes)}</span>
                )
              }
              control={clearButton(target, "Clear", `Clear ${label.toLowerCase()} cache`)}
            />
          ))}
        </div>
      </>
    );
  }
  return (
    <>
      <SettingsCard
        label="This workspace"
        footer={
          (!available || storageStats?.available) && (
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="min-w-0 space-y-1 text-sm">
                <p className="font-medium">
                  {totalBytes === undefined
                    ? "Workspace cache"
                    : `${formatStorageAmount(totalBytes)} cached`}
                </p>
                <p className="text-muted-foreground">Drafts and server data are kept.</p>
              </div>
              {clearButton("all", "Clear all", "Clear all cache")}
            </div>
          )
        }
      >
        {content}
      </SettingsCard>
      {scope && (
        <ConfirmDialog
          destructive
          title={`Clear ${scopeLabels[scope]}?`}
          description="Clears local copies for this workspace and reloads them from the server. Drafts, server data, and other workspaces are kept."
          confirmLabel={refreshState === "error" ? "Try again" : "Clear cache"}
          pending={pending}
          error={
            refreshState === "error"
              ? "Couldn’t finish clearing and refreshing the cache."
              : undefined
          }
          errorDescription="Drafts are unchanged. Check your connection and wait for pending changes to finish, then try again."
          status={!online ? "You’re offline. Reconnect to clear and refresh the cache." : undefined}
          onConfirm={() => void clearCache(scope)}
          onClose={() => setScope(null)}
        />
      )}
    </>
  );
}

function DownloadedMediaSettings() {
  const client = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const available = workspaceCacheAvailable();
  const recovery = useMutation({
    meta: {
      errorMessage: "Couldn’t start recovery. Use Clear Device Cache and Reload in the View menu.",
    },
    mutationFn: recoverDeviceCache,
    // Native recovery can clear records before a window declines the reload.
    onSettled: () =>
      client.invalidateQueries({
        predicate: ({ queryKey }) => queryKey[0] === "organizations" && queryKey[2] === storageKey,
      }),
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
      <SettingsCard title="All workspaces on this device" divided>
        <SettingsRow
          label="Downloaded images"
          description="Images and web files download again when needed."
          control={
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!available || clear.isPending}
              onClick={() => {
                clear.reset();
                setConfirming(true);
              }}
            >
              Clear downloads
            </Button>
          }
        />
        <SettingsRow
          label="Reset device cache"
          description="Clear all cached data and reload. Drafts, sign-in, and agent history are kept."
          control={
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!available || recovery.isPending || clear.isPending}
              onClick={() => recovery.mutate()}
            >
              Reset and reload
            </Button>
          }
        />
      </SettingsCard>
      {confirming && (
        <ConfirmDialog
          destructive
          title="Clear downloaded images?"
          description="Clears downloaded images and web files for all workspaces on this device. Sign-in, workspace data, and drafts are kept. Files download again when needed."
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
