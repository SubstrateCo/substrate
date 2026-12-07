import type { ProviderCalendarOption } from "@substrate/contracts/calendar";
import { isCalendarAccessRequired } from "@substrate/contracts/calendar/access";

import { useQuery } from "@tanstack/react-query";

import { useState } from "react";
import { View } from "react-native";

import { CalendarColorDot } from "../calendar-color";
import { Tag } from "@/components/agent-work/work-ui";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Pressable } from "@/components/ui/pressable";
import { Switch } from "@/components/ui/switch";
import { Text } from "@/components/ui/text";
import { calendarQueries, useCalendarWrite } from "@/features/calendar/queries";
import { FormSheet } from "@/features/records/ui/sheet";
import { EmptyState, ErrorState, LoadingRows } from "@/features/records/ui/states";
import type { QueryScope } from "@/queries/keys";
import { CalendarDays, RotateCcw, TriangleAlert } from "lucide-react-native";

const initialSelection = (options: readonly ProviderCalendarOption[]) =>
  new Set(
    options.flatMap((option) =>
      option.isPrimary && !option.connectedEntityId ? [option.providerCalendarId] : [],
    ),
  );

/** Chooses which of an account's calendars sync with this organization. */
export function ChooseCalendarsSheet({
  scope,
  credentialAccountId,
  accountName,
  reconnecting,
  onReconnect,
  onClose,
}: {
  scope: QueryScope;
  credentialAccountId: string;
  accountName: string;
  reconnecting: boolean;
  onReconnect: () => void;
  onClose: () => void;
}) {
  const query = useQuery(calendarQueries.providerCalendars(scope, credentialAccountId));
  const write = useCalendarWrite(scope);
  const connect = write.connect;
  const options = query.data;
  const accessRequired =
    isCalendarAccessRequired(query.error) || isCalendarAccessRequired(connect.error);
  const [chosen, setChosen] = useState<Set<string> | null>(null);
  const selected = chosen ?? (options ? initialSelection(options) : new Set<string>());
  const toggle = (calendarId: string, checked: boolean) => {
    const next = new Set(selected);
    if (checked) next.add(calendarId);
    else next.delete(calendarId);
    setChosen(next);
  };
  const available = options?.filter((option) => !option.connectedEntityId) ?? [];
  const count = selected.size;
  let list;
  if (query.error)
    list = accessRequired ? null : (
      <ErrorState
        compact
        error={query.error}
        noun="your calendars"
        onRetry={() => void query.refetch()}
      />
    );
  else if (!options) list = <LoadingRows rows={3} label="Loading calendars" />;
  else if (options.length === 0)
    list = (
      <EmptyState
        icon={CalendarDays}
        title="No calendars in this account"
        description="Create a calendar in Google Calendar, then try again."
      />
    );
  else
    list = (
      <View accessibilityLabel="Calendars" className="gap-2">
        {options.map((option) => {
          const connected = !!option.connectedEntityId;
          const checked = connected || selected.has(option.providerCalendarId);
          return (
            <Pressable
              key={option.providerCalendarId}
              pressScale={false}
              disabled={connected || connect.isPending}
              accessibilityRole="switch"
              accessibilityState={{ checked, disabled: connected || connect.isPending }}
              accessibilityLabel={option.name}
              onPress={() => toggle(option.providerCalendarId, !checked)}
              className="min-h-12 flex-row items-center gap-3 rounded-md border border-border px-3 py-2"
            >
              <CalendarColorDot color={option.color} />
              <View className="min-w-0 flex-1 gap-1">
                <Text numberOfLines={1} className="text-sm">
                  {option.name}
                </Text>
                {option.isPrimary || connected ? (
                  <View className="flex-row flex-wrap gap-1">
                    {option.isPrimary ? <Tag label="Primary" /> : null}
                    {connected ? <Tag label="Connected" /> : null}
                  </View>
                ) : null}
              </View>
              <Switch
                checked={checked}
                disabled={connected || connect.isPending}
                onCheckedChange={(value) => toggle(option.providerCalendarId, value)}
                accessibilityLabel={option.name}
              />
            </Pressable>
          );
        })}
      </View>
    );
  return (
    <FormSheet
      title="Add calendars"
      description={`Choose calendars from ${accountName} to sync with this organization.`}
      saveLabel={count > 1 ? `Connect ${count} calendars` : "Connect calendar"}
      dirty={false}
      pending={connect.isPending}
      canSave={!accessRequired && count > 0 && available.length > 0}
      error={accessRequired ? undefined : connect.error}
      onClose={onClose}
      onSave={() =>
        connect.mutate(
          { credentialAccountId, providerCalendarIds: [...selected] },
          { onSuccess: onClose },
        )
      }
    >
      {list}
      {accessRequired ? (
        <View className="gap-3 rounded-lg border border-warning/50 bg-warning/10 p-3">
          <View className="flex-row gap-2">
            <Icon as={TriangleAlert} className="mt-0.5 size-4 text-warning" />
            <Text className="flex-1 text-sm">
              Substrate can’t read this account’s calendars. Reconnect to grant calendar access.
            </Text>
          </View>
          <Button
            variant="outline"
            size="sm"
            className="self-start"
            disabled={reconnecting}
            onPress={onReconnect}
          >
            <Icon as={RotateCcw} className="size-4 text-foreground" />
            <Text>Reconnect with calendar access</Text>
          </Button>
        </View>
      ) : null}
    </FormSheet>
  );
}
