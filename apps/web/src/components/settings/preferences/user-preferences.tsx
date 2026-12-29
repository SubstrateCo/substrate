import { DesktopUpdateSettings } from "@/components/desktop-updates/desktop-updates";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { SegmentedControl } from "@/components/forms/segmented-control";
import {
  SettingsPanel,
  SettingsCard,
  SettingsSection,
  SettingsRow,
} from "@/components/layout/settings";
import { EmojiPopover } from "@/components/messaging/composer/emoji/emoji-picker";
import {
  defaultQuickReactions,
  replaceQuickReaction,
  setQuickReactions,
  useQuickReactionSlots,
} from "@/components/messaging/composer/emoji/quick-reactions";
import { WorkspaceCacheSettings } from "@/components/settings/cache/workspace-cache-settings";
import { DesktopPreferences } from "@/components/settings/preferences/desktop-preferences";
import { KeyboardShortcutsSettings } from "@/components/settings/preferences/keyboard-shortcuts-settings";
import { ThemeControl } from "@/components/theme/theme-control";
import { Button } from "@/components/ui/button";
import { TranscriptionPreference } from "@/components/voice/transcription-preference";
import { useMinWidth } from "@/hooks/media/use-media-query";
import { preferences, usePreference } from "@/lib/device-preferences";
import { Plus, RotateCcw, X } from "lucide-react";

const openingOptions = [
  { value: "unread", label: "First unread" },
  { value: "latest", label: "Latest" },
] as const;

export function UserPreferences({ organizationId }: { organizationId: string | null }) {
  const opening = usePreference(preferences.conversationOpening);
  const mobile = !useMinWidth("md");
  const quickReactions = useQuickReactionSlots();
  const emojis = quickReactions.map((item) => item?.emoji ?? "");
  return (
    <SettingsPanel title="Preferences">
      <SettingsSection title="Appearance">
        <SettingsCard>
          <SettingsRow label="Theme" control={<ThemeControl />} />
        </SettingsCard>
      </SettingsSection>
      <SettingsSection title="Messages">
        <SettingsCard divided>
          <TranscriptionPreference />
          <SettingsRow
            label="When opening a conversation"
            description="Reaching the latest message marks the conversation as read."
            control={
              <SegmentedControl
                aria-label="When opening a conversation"
                value={opening}
                options={openingOptions}
                onValueChange={preferences.conversationOpening.write}
              />
            }
          />
          <SettingsRow
            label="Quick reactions"
            description={
              mobile
                ? "Tap a reaction to replace or remove it. Add up to six."
                : "Click a reaction to replace or remove it. Add up to six."
            }
            control={
              <div
                role="group"
                aria-label="Quick reactions"
                className="flex flex-wrap items-center gap-2 md:[@media(hover:hover)]:gap-y-7 md:[@media(hover:hover)]:pt-4"
              >
                {quickReactions.map((item, slot) => {
                  const remove = () => setQuickReactions(emojis.with(slot, ""));
                  return (
                    <div key={slot} className="group/reaction relative flex justify-center">
                      <EmojiPopover
                        label={item ? `Replace ${item.name}` : `Add quick reaction ${slot + 1}`}
                        onRemove={item ? remove : undefined}
                        onSelect={(next) =>
                          setQuickReactions(replaceQuickReaction(emojis, slot, next))
                        }
                      >
                        <Button
                          type="button"
                          variant="outline"
                          size={mobile ? "icon" : "icon-sm"}
                          aria-label={
                            item ? `Replace ${item.name}` : `Add quick reaction ${slot + 1}`
                          }
                        >
                          {item ? (
                            <span
                              aria-hidden="true"
                              className="text-sm leading-none max-md:text-lg"
                            >
                              {item.emoji}
                            </span>
                          ) : (
                            <Plus aria-hidden="true" className="text-muted-foreground" />
                          )}
                        </Button>
                      </EmojiPopover>
                      {item && !mobile && (
                        <div className="invisible absolute bottom-full group-focus-within/reaction:visible group-hover/reaction:visible [@media(hover:none)]:hidden">
                          <IconAction
                            label={`Remove ${item.name}`}
                            type="button"
                            size="icon-xs"
                            variant="destructive-ghost"
                            onClick={remove}
                          >
                            <X aria-hidden="true" />
                          </IconAction>
                        </div>
                      )}
                    </div>
                  );
                })}
                {emojis.filter(Boolean).join() !== defaultQuickReactions.join() && (
                  <IconAction
                    label="Reset quick reactions"
                    type="button"
                    onClick={() => setQuickReactions([...defaultQuickReactions])}
                  >
                    <RotateCcw aria-hidden="true" />
                  </IconAction>
                )}
              </div>
            }
          />
        </SettingsCard>
      </SettingsSection>
      <KeyboardShortcutsSettings />
      <DesktopPreferences />
      <DesktopUpdateSettings />
      <WorkspaceCacheSettings organizationId={organizationId} />
    </SettingsPanel>
  );
}
