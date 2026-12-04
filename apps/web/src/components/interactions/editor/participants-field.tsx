import { RecordPicker } from "@/components/records/record-picker";
import { Button } from "@/components/ui/button";
import { X } from "lucide-react";

export type ParticipantChoice = { contactEntityId: string; name: string };

/** The contacts an interaction was with: each chosen contact, and a picker that adds another. */
export function ParticipantsField({
  value,
  onChange,
}: {
  value: ParticipantChoice[];
  onChange: (value: ParticipantChoice[]) => void;
}) {
  return (
    <div className="flex flex-col gap-2">
      {value.length > 0 && (
        <ul aria-label="Participants" className="flex flex-wrap gap-1.5">
          {value.map((participant) => (
            <li
              key={participant.contactEntityId}
              className="flex items-center gap-1 rounded-md border bg-muted/40 py-0.5 pr-0.5 pl-2 text-sm"
            >
              <span className="truncate">{participant.name}</span>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label={`Remove ${participant.name}`}
                onClick={() =>
                  onChange(
                    value.filter((other) => other.contactEntityId !== participant.contactEntityId),
                  )
                }
              >
                <X aria-hidden="true" />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <RecordPicker
        // A new key clears the picker after each choice.
        key={value.length}
        kinds={["contact"]}
        label={value.length ? "Add contact" : "Contact"}
        value=""
        onChange={(contactEntityId, name) => {
          if (!contactEntityId || value.some((other) => other.contactEntityId === contactEntityId))
            return;
          onChange([...value, { contactEntityId, name }]);
        }}
      />
    </div>
  );
}
