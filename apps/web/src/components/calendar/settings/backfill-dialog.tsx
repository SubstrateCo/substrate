import { backfillPastDays } from "@substrate/contracts/calendar";

import { ConfirmDialog } from "@/components/feedback/confirm-dialog";

export function BackfillDialog({
  calendarName,
  recordsInteractions,
  pending,
  error,
  onConfirm,
  onClose,
}: {
  calendarName: string;
  recordsInteractions: boolean;
  pending: boolean;
  error: Error | null;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <ConfirmDialog
      title={`Include the past year of ${calendarName}?`}
      description={
        recordsInteractions
          ? `Substrate imports meetings from the last ${backfillPastDays} days. Ended meetings create contacts and interactions for their outside attendees, which every member of this organization can see. This can take a few minutes.`
          : `Substrate imports meetings from the last ${backfillPastDays} days into your calendar. “Create contacts and interactions” is off for this calendar, so they don’t create any.`
      }
      confirmLabel="Include the past year"
      pending={pending}
      error={error}
      errorDescription="Couldn’t start the backfill. Try again."
      onConfirm={onConfirm}
      onClose={onClose}
    />
  );
}
