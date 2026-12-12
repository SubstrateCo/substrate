import { DesktopUpdateSettings } from "@/components/desktop-updates/desktop-updates";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { SegmentedControl } from "@/components/forms/segmented-control";
import { SettingsPanel } from "@/components/layout/settings-page";
import { SettingsCard, SettingsSection, SettingsRow } from "@/components/layout/settings-section";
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
import { Separator } from "@/components/ui/separator";
import { useMediaQuery } from "@/hooks/use-media-query";
import { preferences, usePreference } from "@/lib/device-preferences";
import { Plus, RotateCcw, X } from "lucide-react";

const openingOptions = [
  { value: "unread", label: "First unread" },
  { value: "latest", label: "Latest" },
] as const;

export function UserPreferences({ organizationId }: { organizationId: string | null }) {
  const opening = usePreference(preferences.conversationOpening);
  const mobile = useMediaQuery("(max-width: 767px)");
  const quickReactions = useQuickReactionSlots();
  const emojis = quickReactions.map((item) => item?.emoji ?? "");
  return (
    <SettingsPanel title="Preferences" description="Settings for this device only.">
      <div className="min-w-0 space-y-6">
        <SettingsSection title="Appearance">
          <SettingsCard>
            <SettingsRow
              label="Theme"
              description="System follows your computer’s light or dark setting."
              control={<ThemeControl />}
            />
          </SettingsCard>
        </SettingsSection>
        <SettingsSection title="Messages">
          <SettingsCard>
            <div className="min-w-0">
              <SettingsRow
                label="When opening a conversation"
                description="Start at the first unread message or the latest message. Reaching the latest marks the conversation as read."
                control={
                  <SegmentedControl
                    aria-label="When opening a conversation"
                    value={opening}
                    options={openingOptions}
                    onValueChange={preferences.conversationOpening.write}
                  />
                }
              />
              <Separator />
              <SettingsRow
                label="Quick reactions"
                description={
                  mobile
                    ? "Choose up to six quick reactions for messages. Select one to replace it."
                    : "Choose up to six reactions shown when you point at a message. Select one to replace it."
                }
                control={
                  <div
                    role="group"
                    aria-label="Quick reactions"
                    className="flex flex-wrap items-center gap-2"
                  >
                    {quickReactions.map((item, slot) => (
                      <div key={slot} className="group/reaction relative">
                        <EmojiPopover
                          label={item ? `Replace ${item.name}` : `Add quick reaction ${slot + 1}`}
                          onSelect={(next) =>
                            setQuickReactions(replaceQuickReaction(emojis, slot, next))
                          }
                        >
                          <Button
                            type="button"
                            variant="outline"
                            size="icon"
                            aria-label={
                              item ? `Replace ${item.name}` : `Add quick reaction ${slot + 1}`
                            }
                          >
                            {item ? (
                              <span aria-hidden="true" className="text-lg leading-none">
                                {item.emoji}
                              </span>
                            ) : (
                              <Plus aria-hidden="true" className="text-muted-foreground" />
                            )}
                          </Button>
                        </EmojiPopover>
                        {item && (
                          <div className="absolute -top-1 -right-1 opacity-0 group-focus-within/reaction:opacity-100 group-hover/reaction:opacity-100 [@media(hover:none)]:opacity-100">
                            <IconAction
                              label={`Remove ${item.name}`}
                              type="button"
                              variant="outline"
                              size="icon-xs"
                              // oxlint-disable-next-line shadcn/no-restyle -- This slot's hover remove control is explicitly a small circular badge.
                              className="size-5 rounded-full"
                              onClick={() =>
                                setQuickReactions(
                                  emojis.map((emoji, index) => (index === slot ? "" : emoji)),
                                )
                              }
                            >
                              <X aria-hidden="true" />
                            </IconAction>
                          </div>
                        )}
                      </div>
                    ))}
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
            </div>
          </SettingsCard>
        </SettingsSection>
        <KeyboardShortcutsSettings />
        <DesktopPreferences />
        <DesktopUpdateSettings />
        <WorkspaceCacheSettings organizationId={organizationId} />
      </div>
    </SettingsPanel>
  );
}
