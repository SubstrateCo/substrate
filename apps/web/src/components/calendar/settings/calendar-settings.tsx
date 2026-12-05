import {
  backfillPastDays,
  type CalendarAccountView,
  type CalendarView,
} from "@substrate/contracts/calendar";
import type { GoogleLinkOutcome } from "@substrate/contracts/integrations/google-link";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";

import { useEffect, useState } from "react";

import { ProviderIcon } from "../provider-icon";
import {
  CalendarAccountCard,
  CalendarRow,
  type CalendarAccountActions,
} from "./calendar-account-card";
import { ChooseCalendars } from "./choose-calendars-dialog";
import { useReconnectToast, type ReconnectStatusState } from "./use-reconnect-toast";
import { authClient } from "@/api/auth/client";
import { isCalendarAccessRequired } from "@/api/calendar/access";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { ErrorState } from "@/components/feedback/states/error-state";
import { LoadingState } from "@/components/feedback/states/loading-state";
import { PageBody } from "@/components/layout/page-layout";
import { SettingsPanel } from "@/components/layout/settings-page";
import { SettingsList, SettingsSection } from "@/components/layout/settings-section";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useNow } from "@/hooks/timing/use-now";
import { calendarAccountName } from "@/lib/calendar/groups";
import { canSyncNow, providerLabels } from "@/lib/calendar/labels";
import { accountAccess, reconnectResult } from "@/lib/calendar/reconnect";
import { startGoogleLink } from "@/lib/integrations/google-link";
import {
  invalidateCalendars,
  useCalendarAction,
  useConnectCalendars,
  useSyncCalendars,
  useUpdateCalendar,
} from "@/queries/calendar/mutations";
import { calendarSettingsOptions } from "@/queries/calendar/options";
import { CalendarDays } from "lucide-react";
import { toast } from "sonner";

type Dialog =
  | { kind: "choose"; account: CalendarAccountView }
  | { kind: "remove"; account: CalendarAccountView }
  | { kind: "backfill"; calendar: CalendarView }
  | { kind: "disconnect"; calendar: CalendarView };

function useCalendarAccountLink() {
  return useMutation({ mutationFn: () => startGoogleLink("calendar") });
}

function useUnlinkCalendarAccount(organizationId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (credentialAccountId: string) => {
      const result = await authClient.unlinkAccount({ accountId: credentialAccountId });
      if (result.error) throw new Error("Account unlink failed.");
    },
    onSettled: () => invalidateCalendars(client, organizationId),
  });
}

/** Calendar settings inside the Calendar app, for the session user's own calendars. */
export function CalendarSettings({ link }: { link?: GoogleLinkOutcome }) {
  const { organizationId } = useWorkspaceScope();
  return (
    // Scrolls the settings column inside the Calendar app's content pane.
    <PageBody width="reading">
      <SettingsPanel title="Calendar settings">
        <CalendarSettingsContent
          key={organizationId}
          organizationId={organizationId}
          outcome={link}
        />
      </SettingsPanel>
    </PageBody>
  );
}

function CalendarSettingsContent({
  organizationId,
  outcome,
}: {
  organizationId: string;
  /** How a Google link that returned to this page ended. */
  outcome?: GoogleLinkOutcome;
}) {
  const client = useQueryClient();
  const navigate = useNavigate({ from: "/calendar/" });
  const link = useCalendarAccountLink();
  // The desktop app opens Google in the system browser; this page waits for the owner's return.
  const awaitingBrowser = link.isSuccess && !outcome;
  const query = useQuery({
    ...calendarSettingsOptions(organizationId),
    // Catches a return that skipped the handoff, such as a closed browser tab.
    refetchOnWindowFocus: awaitingBrowser ? "always" : false,
  });
  const now = useNow(true, 30_000);
  const update = useUpdateCalendar(organizationId);
  const action = useCalendarAction(organizationId);
  const sync = useSyncCalendars(organizationId);
  const connect = useConnectCalendars(organizationId);
  const unlink = useUnlinkCalendarAccount(organizationId);
  useEffect(() => {
    // The link changed the account outside this page; show its real state.
    if (outcome) void invalidateCalendars(client, organizationId);
  }, [client, organizationId, outcome]);
  const clearOutcome = () =>
    void navigate({
      to: "/calendar",
      search: (previous) => ({ ...previous, link: undefined }),
      replace: true,
      resetScroll: false,
    });
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const reset = () => {
    for (const mutation of [update, action, sync, connect, link, unlink]) mutation.reset();
  };
  const open = (next: Dialog) => {
    reset();
    setDialog(next);
  };
  const close = () => setDialog(null);
  const accounts = query.data?.accounts ?? [];
  // An account with lost access reports the reconnect in its own notice.
  const accountShowsAccess = accounts.some((account) => accountAccess(account) !== "ok");
  // Action errors are toasts: a banner here would push the accounts down.
  const showError = (error: Error) => {
    if (!isCalendarAccessRequired(error)) {
      toast.error(actionErrorMessage(error, "Couldn’t complete this change. Try again."));
      return;
    }
    if (accountShowsAccess) return;
    toast.error("Substrate lost access to this calendar", {
      description: "Reconnect to grant calendar access again.",
      action: { label: "Reconnect", onClick: () => relink() },
    });
  };
  const relink = () => {
    reset();
    if (outcome) clearOutcome();
    link.mutate(undefined, { onError: showError });
  };
  useReconnectToast(
    query.data && !accountShowsAccess ? reconnectStatus(awaitingBrowser, outcome, accounts) : null,
    providerLabels.google,
    { onRetry: relink, onCancel: link.reset, onDone: clearOutcome },
  );
  if (!query.data) {
    if (query.error)
      return (
        <ErrorState title="Couldn’t load your calendars" onRetry={() => void query.refetch()} />
      );
    return <LoadingState label="Loading calendars" />;
  }
  const settings = query.data;
  const syncingAccountId = sync.isPending ? sync.variables.accountId : null;
  const pendingCalendarId =
    savingCalendar(settings.accounts, update, action, connect) ??
    (sync.isPending && !syncingAccountId ? (sync.variables.calendarEntityIds[0] ?? null) : null);
  const syncCalendars = (calendarEntityIds: string[], accountId: string | null) => {
    reset();
    sync.mutate({ calendarEntityIds, accountId }, { onError: showError });
  };
  const actions: CalendarAccountActions = {
    onSync: (calendar) => syncCalendars([calendar.entityId], null),
    onSyncAccount: (account) =>
      syncCalendars(
        account.calendars.filter(canSyncNow).map((calendar) => calendar.entityId),
        account.credentialAccountId,
      ),
    onRecordsInteractions: (calendar, recordsInteractions) => {
      reset();
      update.mutate(
        { calendarEntityId: calendar.entityId, recordsInteractions },
        { onError: showError },
      );
    },
    onPause: (calendar, paused) => {
      reset();
      update.mutate({ calendarEntityId: calendar.entityId, paused }, { onError: showError });
    },
    onBackfill: (calendar) => open({ kind: "backfill", calendar }),
    onDisconnect: (calendar) => open({ kind: "disconnect", calendar }),
    onReconnect: (calendar) => {
      if (!calendar.credentialAccountId) return;
      reset();
      connect.mutate(
        {
          credentialAccountId: calendar.credentialAccountId,
          providerCalendarIds: [calendar.providerCalendarId],
        },
        { onError: showError },
      );
    },
    onAddCalendars: (account) => open({ kind: "choose", account }),
    onRemoveAccount: (account) => open({ kind: "remove", account }),
    onReconnectAccess: relink,
    onCancelReconnect: link.reset,
  };
  const connectButtons = (variant: "default" | "outline") =>
    settings.providers.map((provider) => (
      <PendingButton
        key={provider}
        variant={variant}
        size={variant === "outline" ? "sm" : "default"}
        pending={link.isPending}
        onClick={relink}
      >
        <ProviderIcon provider={provider} />
        {`Connect ${providerLabels[provider]} account`}
      </PendingButton>
    ));
  return (
    <>
      <SettingsSection
        title="Connected accounts"
        actions={settings.accounts.length > 0 ? connectButtons("outline") : undefined}
      >
        {settings.accounts.length === 0 ? (
          <ContentNotice
            variant="compact"
            icon={CalendarDays}
            title="No calendars connected"
            description="Connect a calendar to see your meetings here and keep contacts up to date."
            action={settings.providers.length > 0 ? connectButtons("default") : undefined}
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
                reconnecting={link.isPending}
                reconnect={awaitingBrowser ? "browser" : (outcome ?? null)}
                actions={actions}
              />
            ))}
          </div>
        )}
      </SettingsSection>
      {settings.detachedCalendars.length > 0 && (
        <SettingsSection title="Disconnected calendars">
          <SettingsList>
            {settings.detachedCalendars.map((calendar) => (
              <CalendarRow key={calendar.entityId} calendar={calendar} now={now} pending={false} />
            ))}
          </SettingsList>
        </SettingsSection>
      )}
      {dialog && (
        <CalendarSettingsDialog
          dialog={dialog}
          organizationId={organizationId}
          action={action}
          connect={connect}
          link={link}
          unlink={unlink}
          onClose={close}
        />
      )}
    </>
  );
}

function CalendarSettingsDialog({
  dialog,
  organizationId,
  action,
  connect,
  link,
  unlink,
  onClose,
}: {
  dialog: Dialog;
  organizationId: string;
  action: ReturnType<typeof useCalendarAction>;
  connect: ReturnType<typeof useConnectCalendars>;
  link: ReturnType<typeof useCalendarAccountLink>;
  unlink: ReturnType<typeof useUnlinkCalendarAccount>;
  onClose: () => void;
}) {
  switch (dialog.kind) {
    case "choose":
      return (
        <ChooseCalendars
          organizationId={organizationId}
          credentialAccountId={dialog.account.credentialAccountId}
          accountName={calendarAccountName(dialog.account)}
          mutation={connect}
          reconnecting={link.isPending}
          reconnectError={link.error}
          onReconnect={() => link.mutate()}
          onClose={onClose}
        />
      );
    case "backfill":
      return (
        <ConfirmDialog
          title={`Include the past year of ${dialog.calendar.name}?`}
          description={
            dialog.calendar.recordsInteractions
              ? `Substrate imports meetings from the last ${backfillPastDays} days. Ended meetings create contacts and interactions for their outside attendees, which every member of this organization can see. This can take a few minutes.`
              : `Substrate imports meetings from the last ${backfillPastDays} days into your calendar. “Create contacts and interactions” is off for this calendar, so they don’t create any.`
          }
          confirmLabel="Include the past year"
          pending={action.isPending}
          error={action.error}
          errorDescription="Couldn’t start the backfill. Try again."
          onClose={onClose}
          onConfirm={() =>
            action.mutate(
              { calendarEntityId: dialog.calendar.entityId, action: "backfill" },
              { onSuccess: onClose },
            )
          }
        />
      );
    case "disconnect":
      return (
        <ConfirmDialog
          destructive
          title={`Disconnect ${dialog.calendar.name}?`}
          description="Substrate stops syncing this calendar. Contacts and interactions it already created are kept."
          confirmLabel="Disconnect calendar"
          pending={action.isPending}
          error={action.error}
          errorDescription="Couldn’t disconnect this calendar. Try again."
          onClose={onClose}
          onConfirm={() =>
            action.mutate(
              { calendarEntityId: dialog.calendar.entityId, action: "disconnect" },
              { onSuccess: onClose },
            )
          }
        />
      );
    case "remove":
      return (
        <ConfirmDialog
          destructive
          title={`Remove ${calendarAccountName(dialog.account)}?`}
          description="Substrate loses access to this account in every organization. Its calendars stop syncing and move to Disconnected calendars; their contacts and interactions are kept."
          confirmLabel="Remove account"
          pending={unlink.isPending}
          error={unlink.error}
          errorDescription="Couldn’t remove this account. Try again."
          onClose={onClose}
          onConfirm={() =>
            unlink.mutate(dialog.account.credentialAccountId, { onSuccess: onClose })
          }
        />
      );
  }
}

function reconnectStatus(
  awaitingBrowser: boolean,
  outcome: GoogleLinkOutcome | undefined,
  accounts: readonly CalendarAccountView[],
): ReconnectStatusState | null {
  if (awaitingBrowser) return "browser";
  if (!outcome) return null;
  const result = reconnectResult(outcome, accounts);
  // The account itself explains access that is still lost.
  return result === "still_lost" ? null : result;
}

function savingCalendar(
  accounts: readonly CalendarAccountView[],
  update: ReturnType<typeof useUpdateCalendar>,
  action: ReturnType<typeof useCalendarAction>,
  connect: ReturnType<typeof useConnectCalendars>,
) {
  return (
    (update.isPending && update.variables.calendarEntityId) ||
    (action.isPending && action.variables.calendarEntityId) ||
    (connect.isPending && connect.variables.providerCalendarIds.length === 1
      ? connectingCalendar(accounts, connect.variables)
      : null) ||
    null
  );
}

function connectingCalendar(
  accounts: readonly CalendarAccountView[],
  variables: { credentialAccountId: string; providerCalendarIds: string[] },
) {
  const account = accounts.find(
    (item) => item.credentialAccountId === variables.credentialAccountId,
  );
  return (
    account?.calendars.find(
      (calendar) => calendar.providerCalendarId === variables.providerCalendarIds[0],
    )?.entityId ?? null
  );
}
