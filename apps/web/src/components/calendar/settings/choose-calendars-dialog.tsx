import type { ProviderCalendarOption } from "@substrate/contracts/calendar";
import { isCalendarAccessRequired } from "@substrate/contracts/calendar/access";

import { useQuery } from "@tanstack/react-query";

import { useId, useState } from "react";

import { CalendarColorDot } from "../calendar-color";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { Tag } from "@/components/feedback/badges/tag";
import { ContentNotice } from "@/components/feedback/content-notice";
import { FormMessage } from "@/components/feedback/dialogs/form-message";
import { modalDialogProps } from "@/components/feedback/dialogs/modal-dialog";
import { InlineNotice } from "@/components/feedback/inline-notice";
import { ErrorState } from "@/components/feedback/states/error-state";
import { LoadingState } from "@/components/feedback/states/loading-state";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldLabel } from "@/components/ui/field";
import type { useConnectCalendars } from "@/queries/calendar/mutations";
import { providerCalendarsOptions } from "@/queries/calendar/options";
import { CalendarDays, RotateCcw, TriangleAlert } from "lucide-react";

const initialSelection = (options: readonly ProviderCalendarOption[]) =>
  new Set(
    options.flatMap((option) =>
      option.isPrimary && !option.connectedEntityId ? [option.providerCalendarId] : [],
    ),
  );

export function ChooseCalendars({
  organizationId,
  credentialAccountId,
  accountName,
  mutation,
  reconnecting,
  reconnectError,
  onReconnect,
  onClose,
}: {
  organizationId: string;
  credentialAccountId: string;
  accountName: string;
  mutation: ReturnType<typeof useConnectCalendars>;
  reconnecting: boolean;
  reconnectError: Error | null;
  onReconnect: () => void;
  onClose: () => void;
}) {
  const id = useId();
  const query = useQuery(providerCalendarsOptions(organizationId, credentialAccountId));
  const options = query.data;
  const loadError = query.error;
  const accessRequired =
    isCalendarAccessRequired(query.error) || isCalendarAccessRequired(mutation.error);
  const pending = mutation.isPending;
  const error = reconnectError ?? mutation.error;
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
  const modal = modalDialogProps({ pending, onClose });
  let list;
  if (loadError)
    list = (
      <ErrorState
        variant="compact"
        title="Couldn’t load your calendars"
        onRetry={() => void query.refetch()}
      />
    );
  else if (!options) list = <LoadingState label="Loading calendars" variant="compact" />;
  else if (options.length === 0)
    list = (
      <ContentNotice
        variant="compact"
        icon={CalendarDays}
        title="No calendars in this account"
        description="Create a calendar in Google Calendar, then try again."
      />
    );
  else
    list = (
      <div role="group" aria-label="Calendars" className="grid gap-2">
        {options.map((option, index) => {
          const connected = !!option.connectedEntityId;
          return (
            <FieldLabel key={option.providerCalendarId} htmlFor={`${id}-${index}`}>
              <Field orientation="horizontal" className="min-w-0">
                <Checkbox
                  id={`${id}-${index}`}
                  checked={connected || selected.has(option.providerCalendarId)}
                  disabled={connected || pending}
                  onCheckedChange={(checked) => toggle(option.providerCalendarId, checked === true)}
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
    );
  return (
    <Dialog {...modal.root}>
      <DialogContent {...modal.content}>
        <DialogHeader>
          <DialogTitle>Add calendars</DialogTitle>
          <DialogDescription className="wrap-anywhere">
            {`Choose calendars from ${accountName} to sync with this organization.`}
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          {!(accessRequired && loadError) && list}
          {/* Below the list: a failed connect can report this, and it must not push the list. */}
          {accessRequired ? (
            <InlineNotice
              icon={TriangleAlert}
              tone="warning"
              action={
                <PendingButton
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
          ) : (
            <FormMessage
              error={error}
              errorDescription="Couldn’t connect these calendars. Try again."
            />
          )}
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" disabled={pending} onClick={onClose}>
            Cancel
          </Button>
          <PendingButton
            pending={pending}
            disabled={accessRequired || count === 0 || available.length === 0}
            onClick={() =>
              mutation.mutate(
                { credentialAccountId, providerCalendarIds: [...selected] },
                { onSuccess: onClose },
              )
            }
          >
            {count > 1 ? `Connect ${count} calendars` : "Connect calendar"}
          </PendingButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
