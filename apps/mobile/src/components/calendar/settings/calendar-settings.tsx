import {
  backfillPastDays,
  type CalendarAccountView,
  type CalendarView,
} from "@substrate/contracts/calendar";
import { isCalendarAccessRequired } from "@substrate/contracts/calendar/access";
import type { CalendarAccountActions } from "@substrate/contracts/calendar/view/account-actions";
import { calendarAccountName } from "@substrate/contracts/calendar/view/groups";
import { canSyncNow, providerLabels } from "@substrate/contracts/calendar/view/labels";
import { accountAccess, reconnectResult } from "@substrate/contracts/calendar/view/reconnect";
import type { GoogleLinkOutcome } from "@substrate/contracts/integrations/google-link";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { useEffect, useEffectEvent, useRef, useState } from "react";
import { ScrollView, View } from "react-native";

import { ProviderIcon } from "../provider-icon";
import { CalendarAccountCard, CalendarRow } from "./calendar-account-card";
import { ChooseCalendarsSheet } from "./choose-calendars-sheet";
import { authClient } from "@/api/auth-client";
import { usePullRefresh } from "@/components/agent-work/pull-refresh";
import { Button } from "@/components/ui/button";
import { haptic } from "@/components/ui/haptics";
import { Text } from "@/components/ui/text";
import { useNow } from "@/features/agent-work/use-now";
import { startCalendarGoogleLink } from "@/features/calendar/google-link";
import { calendarQueries, refreshCalendar, useCalendarWrite } from "@/features/calendar/queries";
import { errorText } from "@/features/records/format";
import { ConfirmSheet } from "@/features/records/ui/sheet";
import { EmptyState, ErrorState, LoadingRows } from "@/features/records/ui/states";
import { captureToast } from "@/lib/toast";
import type { QueryScope } from "@/queries/keys";
import { CalendarDays } from "lucide-react-native";

type Dialog =
  | { kind: "choose"; account: CalendarAccountView }
  | { kind: "remove"; account: CalendarAccountView }
  | { kind: "backfill"; calendar: CalendarView }
  | { kind: "disconnect"; calendar: CalendarView };

/**
 * Calendar settings for the session user's own calendars: connect a Google account, choose its
 * calendars, pause, record interactions, include the past year, sync now, disconnect, remove the
 * account and reconnect. Google opens in an in-app browser session that returns to the app.
 * `link` is how a link that reopened the app ended, when the session's own result was lost.
 */
export function CalendarSettings({ scope, link }: { scope: QueryScope; link?: GoogleLinkOutcome }) {
  const client = useQueryClient();
  const query = useQuery(calendarQueries.settings(scope));
  const refresh = usePullRefresh(() => query.refetch());
  const now = useNow(true, 30_000);
  const write = useCalendarWrite(scope);
  const [outcome, setOutcome] = useState<GoogleLinkOutcome | null>(link ?? null);
  const googleLink = useMutation({ mutationFn: startCalendarGoogleLink });
  const unlink = useMutation({
    mutationFn: async (credentialAccountId: string) => {
      const result = await authClient.unlinkAccount({ accountId: credentialAccountId });
      if (result.error) throw new Error("Account unlink failed.");
    },
    onSettled: () => refreshCalendar(client, scope),
  });
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const accounts = query.data?.accounts ?? [];
  // An account with lost access reports the reconnect in its own notice.
  const accountShowsAccess = accounts.some((account) => accountAccess(account) !== "ok");
  const status =
    query.data && outcome && !accountShowsAccess ? reconnectResult(outcome, accounts) : null;
  useReconnectFeedback(status, () => relink());

  const showError = (error: Error) => {
    const feedback = captureToast();
    if (!isCalendarAccessRequired(error)) {
      feedback.error(errorText(error, "Couldn’t complete this change. Try again."));
      return;
    }
    if (accountShowsAccess) return;
    feedback.error("Substrate lost access to this calendar", {
      description: "Reconnect to grant calendar access again.",
      action: { label: "Reconnect", onClick: () => relink() },
    });
  };
  const reset = () => {
    for (const mutation of [
      write.update,
      write.action,
      write.sync,
      write.connect,
      googleLink,
      unlink,
    ])
      mutation.reset();
  };
  function relink() {
    reset();
    setOutcome(null);
    googleLink.mutate(undefined, {
      onSuccess: (result) => {
        if (result === "dismissed") return;
        // The link changed the account outside this screen; show its real state.
        setOutcome(result);
        void refreshCalendar(client, scope);
      },
      onError: showError,
    });
  }
  const { userId, organizationId } = scope;
  useEffect(() => {
    if (link) void refreshCalendar(client, { userId, organizationId });
  }, [client, userId, organizationId, link]);

  if (!query.data) {
    if (query.error)
      return (
        <ErrorState
          error={query.error}
          noun="your calendars"
          onRetry={() => void query.refetch()}
        />
      );
    return <LoadingRows label="Loading calendars" />;
  }
  const settings = query.data;
  const syncingAccountId = write.sync.isPending ? write.sync.variables.accountId : null;
  const pendingCalendarId =
    (write.update.isPending && write.update.variables.calendarEntityId) ||
    (write.action.isPending && write.action.variables.calendarEntityId) ||
    (write.sync.isPending && !syncingAccountId
      ? (write.sync.variables.calendarEntityIds[0] ?? null)
      : null) ||
    null;
  const syncCalendars = (calendarEntityIds: string[], accountId: string | null) => {
    reset();
    write.sync.mutate({ calendarEntityIds, accountId }, { onError: showError });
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
      haptic("selection");
      write.update.mutate(
        { calendarEntityId: calendar.entityId, recordsInteractions },
        { onError: showError },
      );
    },
    onPause: (calendar, paused) => {
      reset();
      write.update.mutate({ calendarEntityId: calendar.entityId, paused }, { onError: showError });
    },
    onBackfill: (calendar) => setDialog({ kind: "backfill", calendar }),
    onDisconnect: (calendar) => setDialog({ kind: "disconnect", calendar }),
    onReconnect: (calendar) => {
      if (!calendar.credentialAccountId) return;
      reset();
      write.connect.mutate(
        {
          credentialAccountId: calendar.credentialAccountId,
          providerCalendarIds: [calendar.providerCalendarId],
        },
        { onError: showError },
      );
    },
    onAddCalendars: (account) => setDialog({ kind: "choose", account }),
    onRemoveAccount: (account) => setDialog({ kind: "remove", account }),
    onReconnectAccess: relink,
  };
  const connectButtons = (variant: "default" | "outline") =>
    settings.providers.map((provider) => (
      <Button
        key={provider}
        variant={variant}
        size="sm"
        disabled={googleLink.isPending}
        onPress={relink}
      >
        <ProviderIcon provider={provider} />
        <Text>
          {googleLink.isPending ? "Opening…" : `Connect ${providerLabels[provider]} account`}
        </Text>
      </Button>
    ));
  return (
    <ScrollView refreshControl={refresh} contentContainerClassName="gap-6 p-4 pb-10">
      <View className="gap-3">
        <View className="flex-row flex-wrap items-center justify-between gap-2">
          <Text className="text-base font-semibold" accessibilityRole="header">
            Connected accounts
          </Text>
          {settings.accounts.length > 0 ? connectButtons("outline") : null}
        </View>
        {settings.accounts.length === 0 ? (
          <View className="rounded-xl border border-border bg-card">
            <EmptyState
              icon={CalendarDays}
              title="No calendars connected"
              action={
                settings.providers.length > 0 ? <View>{connectButtons("default")}</View> : undefined
              }
            />
          </View>
        ) : (
          settings.accounts.map((account) => (
            <CalendarAccountCard
              key={account.credentialAccountId}
              account={account}
              now={now}
              pendingCalendarId={pendingCalendarId}
              syncingAccount={syncingAccountId === account.credentialAccountId}
              reconnecting={googleLink.isPending}
              outcome={outcome}
              actions={actions}
            />
          ))
        )}
      </View>
      {settings.detachedCalendars.length > 0 ? (
        <View className="gap-3">
          <Text className="text-base font-semibold" accessibilityRole="header">
            Disconnected calendars
          </Text>
          <View className="overflow-hidden rounded-xl border border-border bg-card">
            {settings.detachedCalendars.map((calendar) => (
              <CalendarRow key={calendar.entityId} calendar={calendar} now={now} pending={false} />
            ))}
          </View>
        </View>
      ) : null}
      {dialog?.kind === "choose" ? (
        <ChooseCalendarsSheet
          scope={scope}
          credentialAccountId={dialog.account.credentialAccountId}
          accountName={calendarAccountName(dialog.account)}
          reconnecting={googleLink.isPending}
          onReconnect={relink}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog?.kind === "backfill" ? (
        <ConfirmSheet
          title={`Include the past year of ${dialog.calendar.name}?`}
          description={
            dialog.calendar.recordsInteractions
              ? `Substrate imports meetings from the last ${backfillPastDays} days. Ended meetings create contacts and interactions for their outside attendees, which every member of this organization can see. This can take a few minutes.`
              : `Substrate imports meetings from the last ${backfillPastDays} days into your calendar. “Create contacts and interactions” is off for this calendar, so they don’t create any.`
          }
          confirmLabel="Include the past year"
          pending={write.action.isPending}
          error={write.action.error}
          onCancel={() => setDialog(null)}
          onConfirm={() =>
            write.action.mutate(
              { calendarEntityId: dialog.calendar.entityId, action: "backfill" },
              { onSuccess: () => setDialog(null) },
            )
          }
        />
      ) : null}
      {dialog?.kind === "disconnect" ? (
        <ConfirmSheet
          destructive
          title={`Disconnect ${dialog.calendar.name}?`}
          description="Substrate stops syncing this calendar. Contacts and interactions it already created are kept."
          confirmLabel="Disconnect calendar"
          pending={write.action.isPending}
          error={write.action.error}
          onCancel={() => setDialog(null)}
          onConfirm={() =>
            write.action.mutate(
              { calendarEntityId: dialog.calendar.entityId, action: "disconnect" },
              { onSuccess: () => setDialog(null) },
            )
          }
        />
      ) : null}
      {dialog?.kind === "remove" ? (
        <ConfirmSheet
          destructive
          title={`Remove ${calendarAccountName(dialog.account)}?`}
          description="Substrate loses access to this account in every organization. Its calendars stop syncing and move to Disconnected calendars; their contacts and interactions are kept."
          confirmLabel="Remove account"
          pending={unlink.isPending}
          error={unlink.error}
          onCancel={() => setDialog(null)}
          onConfirm={() =>
            unlink.mutate(dialog.account.credentialAccountId, { onSuccess: () => setDialog(null) })
          }
        />
      ) : null}
    </ScrollView>
  );
}

/**
 * Reports a connect that no account notice covers as a toast, so the screen does not shift:
 * a failure with Try again, then "checking" until the first sync shows access works.
 */
function useReconnectFeedback(
  status: ReturnType<typeof reconnectResult> | null,
  onRetry: () => void,
) {
  const shown = useRef<string | null>(null);
  const retry = useEffectEvent(onRetry);
  const provider = providerLabels.google;
  useEffect(() => {
    if (!status || status === "still_lost" || shown.current === status) return;
    shown.current = status;
    const feedback = captureToast();
    if (status === "failed")
      feedback.error(`${provider} didn't finish connecting`, {
        description: "Nothing changed. Try again and allow access to your calendars.",
        action: { label: "Try again", onClick: () => retry() },
      });
    else if (status === "checking")
      feedback.success(`${provider} account connected`, {
        description: "Checking access to your calendars.",
      });
    else {
      haptic("success");
      feedback.success(`${provider} account connected`, {
        description: "Calendar access is working.",
      });
    }
  }, [status, provider]);
}
