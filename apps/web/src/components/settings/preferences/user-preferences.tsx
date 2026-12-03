import { DesktopUpdateSettings } from "@/components/desktop-updates/desktop-update-settings";
import { SettingsPanel } from "@/components/layout/settings-page";
import { SettingsCard, SettingsSection, SettingsRow } from "@/components/layout/settings-section";
import { ConversationOpeningSettings } from "@/components/settings/preferences/conversation-opening-settings";
import { DesktopPreferences } from "@/components/settings/preferences/desktop-preferences";
import { KeyboardShortcutsSettings } from "@/components/settings/preferences/keyboard-shortcuts-settings";
import { QuickReactionsSettings } from "@/components/settings/preferences/quick-reactions-settings";
import { ThemeControl } from "@/components/theme/theme-control";
import { Separator } from "@/components/ui/separator";

export function UserPreferences() {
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
              <ConversationOpeningSettings />
              <Separator />
              <QuickReactionsSettings />
            </div>
          </SettingsCard>
        </SettingsSection>
        <KeyboardShortcutsSettings />
        <DesktopPreferences />
        <DesktopUpdateSettings />
      </div>
    </SettingsPanel>
  );
}
