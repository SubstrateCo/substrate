import { SegmentedControl } from "@/components/forms/segmented-control";
import { SettingsRow } from "@/components/layout/settings-section";
import { preferences, usePreference } from "@/lib/device-preferences";

const options = [
  { value: "unread", label: "First unread" },
  { value: "latest", label: "Latest" },
] as const;

export function ConversationOpeningSettings() {
  const opening = usePreference(preferences.conversationOpening);
  return (
    <SettingsRow
      label="When opening a conversation"
      description="Start at the first unread message or the latest message. Reaching the latest marks the conversation as read."
      control={
        <SegmentedControl
          aria-label="When opening a conversation"
          value={opening}
          options={options}
          onValueChange={preferences.conversationOpening.write}
        />
      }
    />
  );
}
