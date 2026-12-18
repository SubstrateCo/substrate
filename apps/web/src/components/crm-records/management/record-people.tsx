import type { useRecordPeople } from "./record-people-directory";
import { FormMessage } from "@/components/feedback/dialogs/form-message";
import { SkeletonText } from "@/components/feedback/states/skeleton-text";
import { ActorSelectField } from "@/components/people/actor-select-field";

export function RecordPersonField({
  directory,
  value,
  onValueChange,
  disabled,
}: {
  directory: ReturnType<typeof useRecordPeople>;
  value: string;
  onValueChange: (value: string) => void;
  disabled: boolean;
}) {
  return (
    <ActorSelectField
      label="Person"
      placeholder="Choose a person"
      actors={directory.people}
      value={value || null}
      onChange={(next) => onValueChange(next ?? "")}
      disabled={disabled || directory.pending || !!directory.error}
      searchLabel="Search people"
      unassigned={false}
    >
      {directory.pending && (
        <span role="status" aria-label="Loading workspace people">
          <SkeletonText width="12rem" />
        </span>
      )}
      <FormMessage
        error={directory.error}
        errorDescription="Couldn’t load workspace people. Close this dialog and try again."
      />
    </ActorSelectField>
  );
}
