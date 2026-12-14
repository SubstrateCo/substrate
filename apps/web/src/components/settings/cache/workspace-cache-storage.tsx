import type { CacheScope } from "./workspace-cache-settings";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { SettingsNote, SettingsRow } from "@/components/layout/settings-section";
import { Button } from "@/components/ui/button";
import { HardDrive, RefreshCw } from "lucide-react";

function storageBytes(bytes: number) {
  const exact = `${bytes.toLocaleString()} ${bytes === 1 ? "byte" : "bytes"}`;
  if (bytes < 1024) return exact;
  let unit = "KB";
  let divisor = 1024;
  if (bytes >= 1024 ** 3) {
    unit = "GB";
    divisor = 1024 ** 3;
  } else if (bytes >= 1024 ** 2) {
    unit = "MB";
    divisor = 1024 ** 2;
  }
  return `${(bytes / divisor).toLocaleString(undefined, { maximumFractionDigits: 1 })} ${unit} (${exact})`;
}

export function WorkspaceCacheStorage({
  stats,
  online,
  live,
  refreshing,
  pending,
  onRetry,
  onClear,
}: {
  stats: { messaging: number; projects: number } | undefined | null;
  online: boolean;
  live: boolean;
  refreshing: boolean;
  pending: boolean;
  onRetry: () => void;
  onClear: (scope: CacheScope) => void;
}) {
  const scopes = [
    { scope: "messaging", label: "Messaging", bytes: stats?.messaging },
    { scope: "projects", label: "Projects", bytes: stats?.projects },
    {
      scope: "all",
      label: "Total workspace cache",
      bytes: stats ? stats.messaging + stats.projects : undefined,
    },
  ] as const;
  const missingSize = stats === null ? "In memory" : <span role="status">Reading storage…</span>;
  let syncStatus = "Offline · Reconnect before clearing saved data.";
  if (online)
    syncStatus = live
      ? "Live · Workspace changes are synced through the realtime connection."
      : "Not live · Waiting for the workspace connection to sync.";
  return (
    <>
      <SettingsRow
        label="Sync status"
        description={<span role="status">{syncStatus}</span>}
        control={
          stats !== null && (
            <PendingButton
              type="button"
              variant="outline"
              size="sm"
              pending={refreshing}
              disabled={pending}
              onClick={onRetry}
            >
              <RefreshCw aria-hidden="true" />
              Check storage
            </PendingButton>
          )
        }
      />
      <div className="min-w-0 divide-y">
        {scopes.map(({ scope, label, bytes }) => (
          <SettingsRow
            key={scope}
            label={label}
            description={bytes === undefined ? missingSize : storageBytes(bytes)}
            control={
              <Button
                type="button"
                variant="destructive-ghost"
                size="sm"
                disabled={stats === undefined || pending}
                onClick={() => onClear(scope)}
              >
                {scope === "all" ? "Clear all cache" : `Clear ${label.toLowerCase()} cache`}
              </Button>
            }
          />
        ))}
      </div>
      <SettingsNote icon={<HardDrive aria-hidden="true" />}>
        {stats !== null &&
          "Cache sizes count saved messages and projects, not total device storage. "}
        Clearing affects only this workspace. Drafts and server data are kept.
      </SettingsNote>
    </>
  );
}
