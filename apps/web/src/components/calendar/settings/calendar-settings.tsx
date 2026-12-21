import {
  backfillPastDays,
  type CalendarAccountView,
  type CalendarView,
} from "@substrate/contracts/calendar";
import type { GoogleLinkOutcome } from "@substrate/contracts/integrations/google-link";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";

import { useState } from "react";

import { ProviderIcon } from "../provider-icon";
import { CalendarAccountCard, type CalendarAccountActions } from "./calendar-account-card";
import { CalendarRow } from "./calendar-row";
import { ChooseCalendars } from "./choose-calendars-dialog";
import { useCalendarConnection } from "./use-calendar-connection";
import { useReconnectToast, type ReconnectStatusState } from "./use-reconnect-toast";
import { authClient } from "@/api/auth/client";
import { isCalendarAccessRequired } from "@/api/calendar/access";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { ResourceBoundary } from "@/components/feedback/states/resource-boundary";
import { PageBody } from "@/components/layout/page-layout";
import { SettingsList, SettingsPanel, SettingsSection } from "@/components/layout/settings";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { useNow } from "@/hooks/timing/use-now";
import { calendarAccountName } from "@/lib/calendar/groups";
import { providerLabels } from "@/lib/calendar/labels";
import { accountAccess } from "@/lib/calendar/reconnect";
import { resourceState } from "@/lib/resource-state";
import {
  invalidateCalendars,
  useCalendarAction,
  useConnectCalendars,
  useSyncCalendars,
  useUpdateCalendar,
} from "@/queries/calendar/mutations";
import { CalendarDays } from "lucide-react";
import { toast } from "sonner";

type Dialog =
  | { kind: "choose"; account: CalendarAccountView }
  | { kind: "remove"; account: CalendarAccountView }
  | { kind: "backfill"; calendar: CalendarView }
  | { kind: "disconnect"; calendar: CalendarView };

export function CalendarSettings({ link }: { link?: GoogleLinkOutcome }) {
  const { organizationId } = useWorkspaceScope();
  return (
    <PageBody width="full">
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
  outcome?: GoogleLinkOutcome;
}) {
  const client = useQueryClient();
  const navigate = useNavigate({ from: "/calendar/" });
  const {
    query,
    state: connection,
    awaitingBrowser,
    reconnecting,
    start,
    cancel,
  } = useCalendarConnection(organizationId, outcome);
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
  const clearOutcome = () =>
    void navigate({
      to: "/calendar",
      search: (previous) => ({ ...previous, link: undefined }),
      replace: true,
      resetScroll: false,
    });
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const reset = () => {
    for (const mutation of [update, action, sync, connect, unlink]) mutation.reset();
  };
  const open = (next: Dialog) => {
    reset();
    setDialog(next);
  };
  const close = () => setDialog(null);
  const accounts = query.data?.accounts ?? [];
  const accountShowsAccess = accounts.some((account) => accountAccess(account) !== "ok");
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
    start();
  };
  let status: ReconnectStatusState | null = null;
  if (query.data && !accountShowsAccess) {
    switch (connection.phase) {
      case "browser":
      case "failed":
      case "checking":
      case "restored":
        status = connection.phase;
        break;
      case "idle":
      case "opening":
      case "refreshing":
      case "still_lost":
        break;
    }
  }
  let reconnect: "browser" | GoogleLinkOutcome | null = null;
  if (awaitingBrowser) reconnect = "browser";
  else if (connection.phase === "failed") reconnect = "failed";
  else if (connection.phase === "still_lost") reconnect = "connected";
  useReconnectToast(status, providerLabels.google, {
    onRetry: relink,
    onCancel: cancel,
    onDone: () => {
      cancel();
      clearOutcome();
    },
  });
  const syncingAccountId = sync.isPending ? sync.variables.accountId : null;
  const connectTarget =
    connect.isPending && connect.variables.providerCalendarIds.length === 1
      ? accounts
          .find((item) => item.credentialAccountId === connect.variables.credentialAccountId)
          ?.calendars.find((c) => c.providerCalendarId === connect.variables.providerCalendarIds[0])
          ?.entityId
      : null;
  const pendingCalendarId =
    (update.isPending && update.variables.calendarEntityId) ||
    (action.isPending && action.variables.calendarEntityId) ||
    connectTarget ||
    (sync.isPending && !syncingAccountId ? (sync.variables.calendarEntityIds[0] ?? null) : null);
  const actions: CalendarAccountActions = {
    onSync: (calendars, accountId) => {
      reset();
      sync.mutate(
        { calendarEntityIds: calendars.map((c) => c.entityId), accountId },
        { onError: showError },
      );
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
    onCancelReconnect: cancel,
  };
  const confirm = dialog && dialog.kind !== "choose" ? calendarConfirmation(dialog) : null;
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
              pending={reconnecting}
              onClick={relink}
            >
              <ProviderIcon provider={provider} />
              {`Connect ${providerLabels[provider]}`}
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
                      reconnecting={reconnecting}
                      reconnect={reconnect}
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
                      pending={pendingCalendarId === calendar.entityId}
                      actions={actions}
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
                reconnecting={reconnecting}
                reconnectError={
                  connection.phase === "failed" ? new Error("Couldn’t reconnect. Try again.") : null
                }
                onReconnect={relink}
                onClose={close}
              />
            )}
            {dialog && confirm && (
              <ConfirmDialog
                {...confirm}
                pending={dialog.kind === "remove" ? unlink.isPending : action.isPending}
                error={dialog.kind === "remove" ? unlink.error : action.error}
                onClose={close}
                onConfirm={() => {
                  if (dialog.kind === "remove")
                    unlink.mutate(dialog.account.credentialAccountId, { onSuccess: close });
                  else if (dialog.kind === "backfill" || dialog.kind === "disconnect")
                    action.mutate(
                      { calendarEntityId: dialog.calendar.entityId, action: dialog.kind },
                      { onSuccess: close },
                    );
                }}
              />
            )}
          </>
        );
      }}
    </ResourceBoundary>
  );
}

function calendarConfirmation(dialog: Exclude<Dialog, { kind: "choose" }>) {
  if (dialog.kind === "remove")
    return {
      destructive: true,
      title: `Remove ${calendarAccountName(dialog.account)}?`,
      description:
        "This removes account access in every organization. Calendars stop syncing. Existing contacts and interactions are kept.",
      confirmLabel: "Remove account",
      errorDescription: "Couldn’t remove this account. Try again.",
    };
  if (dialog.kind === "disconnect")
    return {
      destructive: true,
      title: `Remove ${dialog.calendar.name}?`,
      description:
        "This calendar will stop syncing and disappear from your calendar list. It stays in Google. Existing contacts and meeting history are kept. You can add it again later.",
      confirmLabel: "Remove calendar",
      errorDescription: "Couldn’t remove this calendar. Try again.",
    };
  return {
    title: `Include the past year of ${dialog.calendar.name}?`,
    description: dialog.calendar.recordsInteractions
      ? `Substrate imports meetings from the last ${backfillPastDays} days. Ended meetings create contacts and interactions for their outside attendees, which every member of this organization can see. This can take a few minutes.`
      : `Substrate imports meetings from the last ${backfillPastDays} days into your calendar. “Create contacts and interactions” is off for this calendar, so they don’t create any.`,
    confirmLabel: "Include the past year",
    errorDescription: "Couldn’t start the backfill. Try again.",
  };
}
