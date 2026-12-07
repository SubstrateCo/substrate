import { SettingsPage } from "./settings-page";
import { EmptyState } from "@/features/records/ui/states";
import { Video } from "lucide-react-native";

/**
 * Audio and video devices. Calls run in the web and desktop apps; the phone has no call devices
 * to choose yet, so the page says so instead of showing controls that do nothing.
 */
export function MediaSettings() {
  return (
    <SettingsPage
      title="Audio & video"
      description="Device choices are saved for your account on this device only."
    >
      <EmptyState
        icon={Video}
        title="Calls aren’t in the mobile app yet"
        description="Join calls from the web or desktop app. Your device choices there stay as they are."
      />
    </SettingsPage>
  );
}
