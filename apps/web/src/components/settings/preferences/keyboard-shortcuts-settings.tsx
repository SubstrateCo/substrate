import type { DesktopSettingsAPI } from "@substrate/contracts/desktop/settings-ipc";

import {
  areHotkeysEqual,
  useAppHotkeyList,
  useCustomHotkeys,
  useHotkeyRecorder,
  type Hotkey,
  type RegisteredAppHotkeyListItem,
} from "@tanstack/react-hotkeys";
import { useQuery } from "@tanstack/react-query";

import { useState } from "react";

import { IconAction } from "@/components/feedback/actions/icon-action";
import { ErrorState } from "@/components/feedback/states/error-state";
import { SettingsCard, SettingsSection, SettingsRow } from "@/components/layout/settings";
import { ShortcutKeys } from "@/components/shortcuts/shortcut-keys";
import { hotkeySteps, useShortcutLabel } from "@/components/shortcuts/use-shortcut";
import { Button } from "@/components/ui/button";
import { desktopSettingsBridge } from "@/lib/desktop/bridges";
import { desktopShortcutsQueryOptions } from "@/queries/desktop/settings";
import { RotateCcw } from "lucide-react";

const reserved = ["Control+Tab", "Control+Shift+Tab"] as const;
const usesReservedKey = (hotkey: Hotkey) =>
  hotkeySteps(hotkey).some((step) => reserved.some((key) => areHotkeysEqual(step, key)));

export function KeyboardShortcutsSettings() {
  const bridge = desktopSettingsBridge();
  if (!bridge) return null;
  return <SavedKeyboardShortcutsSettings bridge={bridge} />;
}

function SavedKeyboardShortcutsSettings({ bridge }: { bridge: DesktopSettingsAPI }) {
  const items = useAppHotkeyList();
  const { resetCustomHotkeys } = useCustomHotkeys();
  const saved = useQuery(desktopShortcutsQueryOptions(bridge));
  const unread = saved.data === undefined;
  return (
    <SettingsSection
      label="Keyboard shortcuts"
      title="Keyboard shortcuts"
      description="Select Change, then press up to two keys, such as G then H, or one combination, such as Ctrl+K. Press Escape to cancel."
      actions={
        items.some((item) => item.isCustom) && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={unread}
            onClick={resetCustomHotkeys}
          >
            Reset all
          </Button>
        )
      }
    >
      {saved.error && unread && (
        <ErrorState
          variant="compact"
          title="Couldn’t read your shortcuts"
          onRetry={saved.isFetching ? undefined : () => void saved.refetch()}
        />
      )}
      <SettingsCard divided>
        {items.map((item) => (
          <ShortcutRow key={item.appHotkey.id} item={item} disabled={unread} />
        ))}
      </SettingsCard>
    </SettingsSection>
  );
}

function ShortcutRow({
  item: { appHotkey, isCustom },
  disabled,
}: {
  item: RegisteredAppHotkeyListItem;
  disabled: boolean;
}) {
  const { setCustomHotkey, resetCustomHotkey, findConflicts } = useCustomHotkeys();
  const label = useShortcutLabel();
  const [error, setError] = useState<string>();
  const name = appHotkey.meta?.name ?? appHotkey.id;
  const recorder = useHotkeyRecorder({
    maxSteps: 2,
    // A single combination commits after a short pause; a second key commits at once.
    idleTimeoutMs: 1000,
    validate: (hotkey, context) => {
      if (usesReservedKey(hotkey)) return `${label(hotkey)} is used elsewhere in Substrate.`;
      const conflict = findConflicts(appHotkey.id, hotkey, context).at(0);
      return conflict ? `${label(hotkey)} is already used by ${conflict.meta?.name}.` : true;
    },
    onReject: (rejection) => {
      if (rejection.reason !== "validation") return;
      setError(rejection.message);
      recorder.stopRecording();
    },
    onRecord: (hotkey, context) => {
      if (disabled) return;
      setError(undefined);
      setCustomHotkey(appHotkey.id, hotkey, context);
    },
    onCancel: () => setError(undefined),
  });
  const current = appHotkey.hotkey;
  return (
    <SettingsRow
      label={name}
      description={
        error ? (
          <span role="alert" className="text-destructive">
            {error}
          </span>
        ) : undefined
      }
      control={
        <div className="flex items-center gap-2">
          {recorder.isRecording ? (
            <>
              <span role="status" className="text-sm text-muted-foreground">
                {recorder.steps.length ? label(recorder.steps) : "Press keys…"}
              </span>
              <Button type="button" variant="outline" size="sm" onClick={recorder.cancelRecording}>
                Cancel
              </Button>
            </>
          ) : (
            <>
              {current && <ShortcutKeys hotkey={current} />}
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={disabled}
                aria-label={`Change ${name} shortcut${current ? `, now ${label(current)}` : ""}`}
                onClick={() => {
                  setError(undefined);
                  recorder.startRecording();
                }}
              >
                Change
              </Button>
              {isCustom && (
                <IconAction
                  label="Reset to default"
                  type="button"
                  disabled={disabled}
                  aria-label={`Reset ${name} shortcut`}
                  onClick={() => {
                    setError(undefined);
                    resetCustomHotkey(appHotkey.id);
                  }}
                >
                  <RotateCcw aria-hidden="true" />
                </IconAction>
              )}
            </>
          )}
        </div>
      }
    />
  );
}
