import {
  calendarSyncIntervalMs,
  type CalendarProvider,
  type CalendarSettingsView as Settings,
} from "@substrate/contracts/calendar";

import type { ReactNode } from "react";

import { ProviderIcon } from "../provider-icon";
import { CalendarAccountCard, type CalendarAccountActions } from "./calendar-account-card";
import { CalendarRow } from "./calendar-row";
import { ContentNotice } from "@/components/feedback/content-notice";
import { FormMessage } from "@/components/feedback/dialogs/form-message";
import { InlineNotice } from "@/components/feedback/inline-notice";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { PageBody } from "@/components/layout/page-layout";
import { SettingsPanel } from "@/components/layout/settings-page";
import { SettingsList, SettingsSection } from "@/components/layout/settings-section";
import { providerLabels } from "@/lib/calendar/labels";
import { CalendarDays, RotateCcw, TriangleAlert } from "lucide-react";

const syncMinutes = calendarSyncIntervalMs / 60_000;

/** Scrolls the settings column inside the Calendar app's content pane. */
export function CalendarSettingsFrame({ children }: { children: ReactNode }) {
  return (
    <PageBody width="reading">
      <SettingsPanel
        title="Calendar settings"
        description="Connect your calendars and choose which meetings create contacts and interactions."
      >
        {children}
      </SettingsPanel>
    </PageBody>
  );
}

export function CalendarSettingsView({
  settings,
  now,
  pendingCalendarId,
  syncingAccountId,
  linking,
  error,
  errorDescription,
  accessRequired,
  actions,
  onConnect,
}: {
  settings: Settings;
  now: number;
  pendingCalendarId: string | null;
  syncingAccountId: string | null;
  linking: boolean;
  error: Error | null;
  errorDescription: string;
  accessRequired: boolean;
  actions: CalendarAccountActions;
  onConnect: (provider: CalendarProvider) => void;
}) {
  const connect = (variant: "default" | "outline") =>
    settings.providers.map((provider) => (
      <PendingButton
        key={provider}
        variant={variant}
        size={variant === "outline" ? "sm" : "default"}
        pending={linking}
        onClick={() => onConnect(provider)}
      >
        <ProviderIcon provider={provider} />
        {`Connect ${providerLabels[provider]} account`}
      </PendingButton>
    ));
  return (
    <>
      <SettingsSection
        title="Connected accounts"
        description={`Calendars sync every ${syncMinutes} minutes. After a meeting with outside attendees ends, they’re added as contacts with an interaction for the meeting.`}
        actions={settings.accounts.length > 0 ? connect("outline") : undefined}
      >
        {accessRequired && (
          <InlineNotice
            icon={TriangleAlert}
            tone="warning"
            action={
              <PendingButton
                variant="outline"
                size="sm"
                pending={linking}
                onClick={actions.onReconnectAccess}
              >
                <RotateCcw aria-hidden />
                Reconnect with calendar access
              </PendingButton>
            }
          >
            Substrate lost access to this calendar. Reconnect to grant calendar access again.
          </InlineNotice>
        )}
        {error && <FormMessage error={error} errorDescription={errorDescription} />}
        {settings.accounts.length === 0 ? (
          <ContentNotice
            variant="compact"
            icon={CalendarDays}
            title="No calendars connected"
            description="Connect a calendar to see your meetings here and keep contacts up to date."
            action={settings.providers.length > 0 ? connect("default") : undefined}
          />
        ) : (
          <div className="grid gap-4">
            {settings.accounts.map((account) => (
              <CalendarAccountCard
                key={account.credentialAccountId}
                account={account}
                now={now}
                pendingCalendarId={pendingCalendarId}
                syncingAccount={syncingAccountId === account.credentialAccountId}
                reconnecting={linking}
                actions={actions}
              />
            ))}
          </div>
        )}
      </SettingsSection>
      {settings.detachedCalendars.length > 0 && (
        <SettingsSection
          title="Disconnected calendars"
          description="Their account was removed. Meetings and interactions they recorded are kept."
        >
          <SettingsList>
            {settings.detachedCalendars.map((calendar) => (
              <CalendarRow key={calendar.entityId} calendar={calendar} now={now} pending={false} />
            ))}
          </SettingsList>
        </SettingsSection>
      )}
    </>
  );
}
