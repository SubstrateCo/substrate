import type { DictationAPI } from "@substrate/contracts/desktop/dictation-ipc";

import { SettingsRow } from "@/components/layout/settings-section";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { dictationBridge } from "@/lib/desktop/bridges";
import { useDictationPreference, useDictationStatus } from "@/queries/desktop/dictation";
import { toast } from "sonner";

export function DictationPreference() {
  const bridge = dictationBridge();
  return bridge ? <ConnectedDictationPreference bridge={bridge} /> : null;
}

function ConnectedDictationPreference({ bridge }: { bridge: DictationAPI }) {
  const status = useDictationStatus(bridge);
  const update = useDictationPreference(bridge);
  let description =
    "Use local Hex dictation in messages and threads on this computer. Hex’s own global shortcut is separate.";
  if (status.isError) description = "Could not check Hex. Reopen preferences to try again.";
  else if (status.data && !status.data.installed)
    description = "Install Hex on this computer to dictate messages and thread replies.";
  return (
    <SettingsRow
      label="Dictation with Hex"
      htmlFor="desktop-dictation"
      description={description}
      control={
        status.isPending ? (
          <div className="h-5 w-9">
            <Skeleton role="status" aria-label="Checking Hex" />
          </div>
        ) : (
          <Switch
            id="desktop-dictation"
            checked={status.data?.enabled ?? false}
            disabled={!status.data?.installed || update.isPending}
            onCheckedChange={(enabled) =>
              update.mutate(enabled, {
                onError: () => toast.error("Couldn’t save your dictation preference."),
              })
            }
          />
        )
      }
    />
  );
}
