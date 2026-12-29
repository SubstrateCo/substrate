import type { ProviderCalendarOption } from "@substrate/contracts/calendar";

import { useQuery } from "@tanstack/react-query";

import { useId, useState } from "react";

import { CalendarColorDot } from "../calendar-color";
import { isCalendarAccessRequired } from "@/api/calendar/access";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { Tag } from "@/components/feedback/badges/tag";
import { ContentNotice } from "@/components/feedback/content-notice";
import { FormDialog } from "@/components/feedback/dialogs/form-dialog";
import { InlineNotice } from "@/components/feedback/inline-notice";
import { LoadingState } from "@/components/feedback/states/loading-state";
import { ResourceBoundary } from "@/components/feedback/states/resource-boundary";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldLabel } from "@/components/ui/field";
import type { CalendarConnectionState } from "@/lib/calendar/connection-machine";
import { resourceState } from "@/lib/resource-state";
import type { useConnectCalendars } from "@/queries/calendar/mutations";
import { providerCalendarsOptions } from "@/queries/calendar/options";
import { CalendarDays, RotateCcw, TriangleAlert } from "lucide-react";

function useCalendarSelection(items: readonly ProviderCalendarOption[] = []) {
  const [chosen, setChosen] = useState<Set<string> | null>(null);
  const selected = chosen ?? new Set<string>();
  let available = false;
  for (const item of items) {
    if (item.connectedEntityId) continue;
    available = true;
    if (!chosen && item.isPrimary) selected.add(item.providerCalendarId);
  }
  return { selected, setChosen, canConnect: available && selected.size > 0 };
}

export function ChooseCalendars({
  organizationId,
  credentialAccountId,
  accountName,
  mutation,
  connectionPhase,
  onReconnect,
  onClose,
}: {
  organizationId: string;
  credentialAccountId: string;
  accountName: string;
  mutation: ReturnType<typeof useConnectCalendars>;
  connectionPhase: CalendarConnectionState["phase"];
  onReconnect: () => void;
  onClose: () => void;
}) {
  const id = useId();
  const reconnecting = connectionPhase === "opening";
  const reconnectError =
    connectionPhase === "failed" ? new Error("Couldn’t reconnect. Try again.") : null;
  const query = useQuery(providerCalendarsOptions(organizationId, credentialAccountId));
  const accessRequired =
    isCalendarAccessRequired(query.error) || isCalendarAccessRequired(mutation.error);
  const { selected, setChosen, canConnect } = useCalendarSelection(query.data);
  const disabled = accessRequired || !canConnect;
  return (
    <FormDialog
      title="Add calendars"
      description={
        <span className="wrap-anywhere">{`Choose calendars from ${accountName} to sync with this organization.`}</span>
      }
      saveLabel={selected.size > 1 ? `Connect ${selected.size} calendars` : "Connect calendar"}
      pending={mutation.isPending}
      disabled={disabled}
      error={accessRequired ? null : (reconnectError ?? mutation.error)}
      errorDescription="Couldn’t connect these calendars. Try again."
      onClose={onClose}
      onSubmit={() => {
        if (!disabled)
          mutation.mutate(
            { credentialAccountId, providerCalendarIds: [...selected] },
            { onSuccess: onClose },
          );
      }}
    >
      {!(accessRequired && query.error) && (
        <ResourceBoundary
          state={resourceState(query)}
          name="calendars"
          variant="compact"
          loading={<LoadingState label="Loading calendars" variant="compact" />}
          onRetry={() => void query.refetch()}
        >
          {(items) =>
            items.length === 0 ? (
              <ContentNotice
                variant="compact"
                icon={CalendarDays}
                title="No calendars in this account"
                description="Create a calendar in Google Calendar, then try again."
              />
            ) : (
              <div role="group" aria-label="Calendars" className="grid gap-2">
                {items.map((option, index) => {
                  const connected = !!option.connectedEntityId;
                  return (
                    <FieldLabel key={option.providerCalendarId} htmlFor={`${id}-${index}`}>
                      <Field orientation="horizontal">
                        <Checkbox
                          id={`${id}-${index}`}
                          checked={connected || selected.has(option.providerCalendarId)}
                          disabled={connected || mutation.isPending}
                          onCheckedChange={(checked) => {
                            const next = new Set(selected);
                            if (checked === true) next.add(option.providerCalendarId);
                            else next.delete(option.providerCalendarId);
                            setChosen(next);
                          }}
                        />
                        <CalendarColorDot color={option.color} />
                        <div className="min-w-0 flex-1 sm:flex sm:items-center sm:gap-2">
                          <span className="block min-w-0 truncate sm:flex-1" title={option.name}>
                            {option.name}
                          </span>
                          {(option.isPrimary || connected) && (
                            <div className="mt-1 flex flex-wrap gap-1 sm:mt-0">
                              {option.isPrimary && <Tag>Primary</Tag>}
                              {connected && <Tag>Connected</Tag>}
                            </div>
                          )}
                        </div>
                      </Field>
                    </FieldLabel>
                  );
                })}
              </div>
            )
          }
        </ResourceBoundary>
      )}
      {accessRequired && (
        <InlineNotice
          icon={TriangleAlert}
          tone="warning"
          action={
            <PendingButton
              type="button"
              variant="outline"
              size="sm"
              pending={reconnecting}
              onClick={onReconnect}
            >
              <RotateCcw aria-hidden />
              Reconnect with calendar access
            </PendingButton>
          }
        >
          Substrate can’t read this account’s calendars. Reconnect to grant calendar access.
        </InlineNotice>
      )}
    </FormDialog>
  );
}
