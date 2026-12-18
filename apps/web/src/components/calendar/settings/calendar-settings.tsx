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
import { ResourceBoundary } from "@/components/feedback/states/resource-boundary";
import { PageBody } from "@/components/layout/page-layout";
import { SettingsPanel, SettingsList, SettingsSection } from "@/components/layout/settings";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useNow } from "@/hooks/timing/use-now";
import { calendarAccountName } from "@/lib/calendar/groups";
import { providerLabels } from "@/lib/calendar/labels";
import { accountAccess, reconnectResult } from "@/lib/calendar/reconnect";
import { startGoogleLink } from "@/lib/integrations/google-link";
import { resourceState } from "@/lib/resource-state";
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
  const link = useMutation({ mutationFn: () => startGoogleLink("calendar") });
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
  const unlink = useMutation({
    mutationFn: async (accountId: string) => {
      const result = await authClient.unlinkAccount({ accountId });
      if (result.error) throw new Error("Account unlink failed.");
    },
    onSettled: () => invalidateCalendars(client, organizationId),
  });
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
  let status: ReconnectStatusState | null = null;
  if (query.data && !accountShowsAccess) {
    if (awaitingBrowser) status = "browser";
    else if (outcome) {
      const result = reconnectResult(outcome, accounts);
      if (result !== "still_lost") status = result;
    }
  }
  useReconnectToast(status, providerLabels.google, {
    onRetry: relink,
    onCancel: link.reset,
    onDone: clearOutcome,
  });
  const syncingAccountId = sync.isPending ? sync.variables.accountId : null;
  const pendingCalendarId =
    (update.isPending && update.variables.calendarEntityId) ||
    (action.isPending && action.variables.calendarEntityId) ||
    (connect.isPending && connectingCalendar(accounts, connect.variables)) ||
    (sync.isPending && !syncingAccountId ? (sync.variables.calendarEntityIds[0] ?? null) : null);
  const actions: CalendarAccountActions = {
    onSync: (calendars, accountId) => {
      reset();
      const calendarEntityIds = calendars.map((calendar) => calendar.entityId);
      sync.mutate({ calendarEntityIds, accountId }, { onError: showError });
    },
    onUpdate: (calendar, change) => {
      reset();
      update.mutate({ calendarEntityId: calendar.entityId, ...change }, { onError: showError });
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
  return (
    <ResourceBoundary
      state={resourceState(query)}
      name="calendars"
      onRetry={() => void query.refetch()}
    >
      {(settings) => {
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
                    <CalendarRow
                      key={calendar.entityId}
                      calendar={calendar}
                      now={now}
                      pending={false}
                    />
                  ))}
                </SettingsList>
              </SettingsSection>
            )}
            {dialog?.kind === "choose" && (
              <ChooseCalendars
                organizationId={organizationId}
                credentialAccountId={dialog.account.credentialAccountId}
                accountName={calendarAccountName(dialog.account)}
                mutation={connect}
                reconnecting={link.isPending}
                reconnectError={link.error}
                onReconnect={() => link.mutate()}
                onClose={close}
              />
            )}
            {(dialog?.kind === "backfill" || dialog?.kind === "disconnect") && (
              <ConfirmDialog
                {...calendarConfirmation(dialog)}
                pending={action.isPending}
                error={action.error}
                onClose={close}
                onConfirm={() =>
                  action.mutate(
                    { calendarEntityId: dialog.calendar.entityId, action: dialog.kind },
                    { onSuccess: close },
                  )
                }
              />
            )}
            {dialog?.kind === "remove" && (
              <ConfirmDialog
                destructive
                title={`Remove ${calendarAccountName(dialog.account)}?`}
                description="Substrate loses access to this account in every organization. Its calendars stop syncing and move to Disconnected calendars; their contacts and interactions are kept."
                confirmLabel="Remove account"
                pending={unlink.isPending}
                error={unlink.error}
                errorDescription="Couldn’t remove this account. Try again."
                onClose={close}
                onConfirm={() =>
                  unlink.mutate(dialog.account.credentialAccountId, { onSuccess: close })
                }
              />
            )}
          </>
        );
      }}
    </ResourceBoundary>
  );
}

function calendarConfirmation({ kind, calendar }: Extract<Dialog, { calendar: CalendarView }>) {
  if (kind === "disconnect")
    return {
      destructive: true,
      title: `Disconnect ${calendar.name}?`,
      description:
        "Substrate stops syncing this calendar. Contacts and interactions it already created are kept.",
      confirmLabel: "Disconnect calendar",
      errorDescription: "Couldn’t disconnect this calendar. Try again.",
    };
  return {
    title: `Include the past year of ${calendar.name}?`,
    description: calendar.recordsInteractions
      ? `Substrate imports meetings from the last ${backfillPastDays} days. Ended meetings create contacts and interactions for their outside attendees, which every member of this organization can see. This can take a few minutes.`
      : `Substrate imports meetings from the last ${backfillPastDays} days into your calendar. “Create contacts and interactions” is off for this calendar, so they don’t create any.`,
    confirmLabel: "Include the past year",
    errorDescription: "Couldn’t start the backfill. Try again.",
  };
}

function connectingCalendar(
  accounts: readonly CalendarAccountView[],
  {
    credentialAccountId,
    providerCalendarIds,
  }: { credentialAccountId: string; providerCalendarIds: string[] },
) {
  if (providerCalendarIds.length !== 1) return null;
  const account = accounts.find((item) => item.credentialAccountId === credentialAccountId);
  return account?.calendars.find(
    (calendar) => calendar.providerCalendarId === providerCalendarIds[0],
  )?.entityId;
}
