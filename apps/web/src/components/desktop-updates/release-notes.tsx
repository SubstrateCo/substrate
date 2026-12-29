import type {
  DesktopUpdatesAPI,
  DesktopUpdateStatus,
} from "@substrate/contracts/desktop/updates-ipc";

import { useQuery } from "@tanstack/react-query";

import { useEffect, useState } from "react";

import { ReleaseNotesDialog } from "./release-notes-dialog";
import { useDesktopUpdates } from "./update-status";
import { SettingsRow } from "@/components/layout/settings";
import { Switch } from "@/components/ui/switch";
import { updatesBridge } from "@/lib/desktop/bridges";
import { preferences, usePreference } from "@/lib/device-preferences";
import { desktopReleaseNotesQueryOptions } from "@/queries/desktop/release-notes";

export function DesktopReleaseNotes() {
  const bridge = updatesBridge();
  const status = useDesktopUpdates(bridge);
  const enabled = usePreference(preferences.releaseNotesEnabled);
  const current = status?.install !== "unavailable" ? status?.appVersion : undefined;
  useEffect(() => {
    if (!enabled && current) preferences.releaseNotesVersion.write(current);
  }, [enabled, current]);
  if (!bridge || !status || status.install === "unavailable") return null;
  if (!enabled) return null;
  return <ReleaseNotes key={status.appVersion} bridge={bridge} status={status} />;
}

function ReleaseNotes({
  bridge,
  status,
}: {
  bridge: DesktopUpdatesAPI;
  status: DesktopUpdateStatus;
}) {
  const [previous] = useState(() => preferences.releaseNotesVersion.read());
  const [closed, setClosed] = useState(false);
  const notes = useQuery({
    ...desktopReleaseNotesQueryOptions(bridge, status.appVersion, previous),
    enabled: previous !== status.appVersion,
  });
  const installing = status.state.status === "installing";
  useEffect(() => {
    if (notes.data !== undefined && notes.data !== null && !installing)
      preferences.releaseNotesVersion.write(status.appVersion);
  }, [notes.data, status.appVersion, installing]);

  return (
    <ReleaseNotesDialog
      notes={notes.data ?? []}
      open={!closed && !installing}
      onClose={() => setClosed(true)}
      onDisable={() => {
        preferences.releaseNotesEnabled.write(false);
        setClosed(true);
      }}
    />
  );
}

export function ReleaseNotesSetting() {
  const enabled = usePreference(preferences.releaseNotesEnabled);
  return (
    <SettingsRow
      label="Release notes"
      htmlFor="desktop-release-notes"
      description="Show what’s new after desktop updates. Saved on this device."
      control={
        <Switch
          id="desktop-release-notes"
          checked={enabled}
          onCheckedChange={preferences.releaseNotesEnabled.write}
        />
      }
    />
  );
}
