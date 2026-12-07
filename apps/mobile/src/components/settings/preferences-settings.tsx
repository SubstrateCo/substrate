import { emojiCategories } from "@substrate/contracts/messaging/emoji";
import {
  defaultQuickReactions,
  replaceQuickReaction,
} from "@substrate/contracts/messaging/quick-reactions";

import { useState } from "react";
import { View } from "react-native";

import { SettingsBlock, SettingsPage } from "./settings-page";
import { ThemeControl } from "./theme-control";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { SettingsSection } from "@/components/ui/settings-list";
import { Text } from "@/components/ui/text";
import {
  setConversationOpening,
  setQuickReactions,
  useConversationOpening,
  useQuickReactions,
} from "@/features/preferences";
import { PickerSheet } from "@/features/records/ui/sheet";
import { RotateCcw } from "lucide-react-native";

const openingOptions = [
  { value: "unread", label: "First unread" },
  { value: "latest", label: "Latest" },
] as const;

/** Picks the emoji that replaces one quick reaction. */
function EmojiChoice({
  title,
  onSelect,
  onClose,
}: {
  title: string;
  onSelect: (emoji: string) => void;
  onClose: () => void;
}) {
  const [search, setSearch] = useState("");
  const needle = search.trim().toLowerCase();
  const choices = emojiCategories
    .flatMap((category) => category.emojis)
    .filter((item) => !needle || item.name.toLowerCase().includes(needle))
    .slice(0, 200)
    .map((item) => ({ value: item.emoji, label: `${item.emoji}  ${item.name}` }));
  return (
    <PickerSheet
      title={title}
      choices={choices}
      value={null}
      searchable
      search={search}
      onSearch={setSearch}
      onSelect={onSelect}
      onClose={onClose}
    />
  );
}

/** Settings for this device only, as the web `UserPreferences`. */
export function PreferencesSettings() {
  const opening = useConversationOpening();
  const quickReactions = useQuickReactions();
  const emojis = quickReactions.map((item) => item.emoji);
  const [replacing, setReplacing] = useState<number>();
  return (
    <SettingsPage title="Preferences" description="Settings for this device only.">
      <SettingsSection title="Appearance">
        <SettingsBlock
          title="Theme"
          description="System follows your phone’s light or dark setting."
        >
          <ThemeControl />
        </SettingsBlock>
      </SettingsSection>
      <SettingsSection title="Messages">
        <SettingsBlock
          title="When opening a conversation"
          description="Start at the first unread message or the latest message. Reaching the latest marks the conversation as read."
        >
          <SegmentedControl
            accessibilityLabel="When opening a conversation"
            value={opening}
            options={openingOptions}
            onValueChange={setConversationOpening}
          />
        </SettingsBlock>
        <SettingsBlock
          title="Quick reactions"
          description="Quick reactions for messages. Select one to replace it."
        >
          <View
            role="group"
            accessibilityLabel="Quick reactions"
            className="flex-row items-center gap-2"
          >
            {quickReactions.map(({ emoji, name }, slot) => (
              <Button
                key={slot}
                variant="outline"
                size="icon"
                className="size-11"
                accessibilityLabel={`Replace ${name}`}
                onPress={() => setReplacing(slot)}
              >
                <Text className="text-lg">{emoji}</Text>
              </Button>
            ))}
            {emojis.join() !== defaultQuickReactions.join() ? (
              <Button
                variant="ghost"
                size="icon"
                className="size-11"
                accessibilityLabel="Reset quick reactions"
                onPress={() => setQuickReactions([...defaultQuickReactions])}
              >
                <Icon as={RotateCcw} className="size-4 text-muted-foreground" />
              </Button>
            ) : null}
          </View>
        </SettingsBlock>
      </SettingsSection>
      {replacing !== undefined ? (
        <EmojiChoice
          title={`Replace ${quickReactions[replacing]?.name ?? "reaction"}`}
          onSelect={(next) => setQuickReactions(replaceQuickReaction(emojis, replacing, next))}
          onClose={() => setReplacing(undefined)}
        />
      ) : null}
    </SettingsPage>
  );
}
